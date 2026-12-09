import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ScipDocumentFacts, ScipSnapshot } from '../store/scip-snapshot.js';
import { z } from 'zod';
import { decodeScip, type ScipDocument, type ScipSymbol } from './scip-protobuf.js';
import { sha256 } from './symbol-span.js';

const coordinate = z.number().int().nonnegative();
const range = z.array(coordinate);
const single = z.object({ line: coordinate.default(0), startCharacter: coordinate.default(0),
  endCharacter: coordinate.default(0) }).transform((p) => [p.line, p.startCharacter, p.endCharacter]);
const multi = z.object({ startLine: coordinate.default(0), startCharacter: coordinate.default(0),
  endLine: coordinate.default(0), endCharacter: coordinate.default(0) })
  .transform((p) => [p.startLine, p.startCharacter, p.endLine, p.endCharacter]);
const jsonIndex = z.object({ documents: z.array(z.object({
  relativePath: z.string(),
  language: z.string().optional(),
  text: z.string().optional(),
  positionEncoding: z.union([z.number(), z.string()]).optional(),
  occurrences: z.array(z.object({
    symbol: z.string().optional(),
    symbolRoles: coordinate.optional(),
    range: range.optional(),
    enclosingRange: range.optional(),
    singleLineRange: single.optional(),
    multiLineRange: multi.optional(),
    singleLineEnclosingRange: single.optional(),
    multiLineEnclosingRange: multi.optional(),
  }).transform((o) => ({
    ...o, range: o.singleLineRange ?? o.multiLineRange ?? o.range,
    enclosingRange: o.singleLineEnclosingRange ?? o.multiLineEnclosingRange ?? o.enclosingRange,
  }))).optional(),
  symbols: z.array(z.object({
    symbol: z.string(),
    displayName: z.string().optional(),
    kind: z.union([z.string(), z.number()]).optional(),
    documentation: z.array(z.string()).optional(),
    signatureDocumentation: z.object({ text: z.string().optional() }).optional(),
    relationships: z.array(z.object({
      symbol: z.string(),
      isReference: z.boolean().optional(),
      isImplementation: z.boolean().optional(),
      isTypeDefinition: z.boolean().optional(),
      isDefinition: z.boolean().optional(),
    })).optional(),
  })).optional(),
})) });

interface Point { line: number; column: number; offset: number }
interface Span { start: Point; end: Point }
interface ImportOccurrence extends Span {
  id: string;
  spelling: string;
  snippet: string;
  definition: boolean;
  enclosing?: Span;
}
interface ImportDocument {
  path: string;
  lang: string;
  hash: string;
  mtime: number;
  lines: number;
  occurrences: ImportOccurrence[];
  symbols: Map<string, ScipSymbol>;
}

function symbolKey(path: string, id: string): string {
  return id.startsWith('local ') ? JSON.stringify([path, id]) : id;
}

function columns(text: string, index: number, encoding: ScipDocument['positionEncoding']): number {
  switch (encoding) {
    case 1:
    case 'UTF8CodeUnitOffsetFromLineStart': {
      const bytes = Buffer.from(text);
      if (index > bytes.length || (index < bytes.length && (bytes[index] & 192) === 128)) return -1;
      return bytes.subarray(0, index).toString().length;
    }
    case 3:
    case 'UTF32CodeUnitOffsetFromLineStart': {
      const points = Array.from(text);
      return index <= points.length ? points.slice(0, index).join('').length : -1;
    }
    default: return index;
  }
}

function prepareDocument(root: string, document: ScipDocument): ImportDocument {
  const path = document.relativePath;
  if (!path || /[\\:\0]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid SCIP document path "${path}".`);
  }
  const fullPath = join(root, path);
  if (!statSync(fullPath).isFile() || realpathSync.native(fullPath) !== fullPath) {
    throw new Error(`SCIP document must be a regular workspace file: ${path}`);
  }
  const raw = readFileSync(fullPath);
  const source = raw.toString('utf8').replace(/\r\n/g, '\n');
  if (document.text && document.text.replace(/\r\n/g, '\n') !== source) {
    throw new Error(`SCIP document text differs from the workspace: ${path}`);
  }
  const lines = source.split('\n');
  let offset = 0;
  const offsets = lines.map((line) => {
    const start = offset;
    offset += line.length + 1;
    return start;
  });
  const point = (row: number, character: number): Point => {
    const line = lines[row];
    const column = line === undefined || character < 0 ? -1 : columns(line, character, document.positionEncoding);
    if (column < 0 || column > line.length) throw new Error(`Invalid SCIP position in ${path}.`);
    return { line: row + 1, column: column + 1, offset: offsets[row] + column };
  };
  const span = (values: number[]): Span => {
    if (values.length !== 3 && values.length !== 4) throw new Error(`Invalid SCIP range in ${path}.`);
    const start = point(values[0], values[1]);
    const end = point(values.length === 4 ? values[2] : values[0], values.at(-1)!);
    if (end.offset < start.offset) throw new Error(`Reversed SCIP range in ${path}.`);
    return { start, end };
  };
  const symbols = new Map((document.symbols ?? []).filter((info) => info.symbol)
    .map((info) => [symbolKey(path, info.symbol), info]));
  const occurrences = (document.occurrences ?? []).filter((o) => o.symbol).map((o) => {
    const location = span(o.range ?? []);
    return {
      ...location,
      enclosing: o.enclosingRange?.length ? span(o.enclosingRange) : undefined,
      id: symbolKey(path, o.symbol!),
      definition: !!((o.symbolRoles ?? 0) & 1),
      spelling: source.slice(location.start.offset, location.end.offset),
      snippet: lines[location.start.line - 1].trim().slice(0, 160),
    };
  }).sort((a, b) => a.start.offset - b.start.offset || a.end.offset - b.end.offset || compare(a.id, b.id));
  return { path, lang: document.language || 'unknown', hash: sha256(raw),
    mtime: Math.trunc(statSync(fullPath).mtimeMs), lines: lines.length, occurrences, symbols };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function readScipIndex(rootDir: string, file: string): ScipSnapshot {
  const bytes = readFileSync(file);
  const json = file.toLowerCase().endsWith('.json');
  const documents = json
    ? jsonIndex.parse(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''), (key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).map(([field, entry]) =>
              [field.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), entry]))
          : value)).documents
    : decodeScip(bytes);
  const root = realpathSync.native(rootDir);
  const snapshot = documents.map((document) => prepareDocument(root, document)).sort((a, b) => compare(a.path, b.path));
  if (new Set(snapshot.map(({ path }) => path)).size !== snapshot.length) throw new Error('Duplicate SCIP documents');
  return snapshot.map(prepareFacts);
}

const kinds: Record<number, string> = {
  7: 'class', 8: 'constant', 9: 'constructor', 11: 'enum', 15: 'field', 17: 'function',
  21: 'interface', 26: 'method', 66: 'method',
};

function prepareFacts({ path, lang, hash, mtime, lines, occurrences, symbols }: ImportDocument): ScipDocumentFacts {
  const definitions = new Map<string, ScipDocumentFacts['definitions'][number]>();
  const references: ScipDocumentFacts['references'] = [];
  for (const occurrence of occurrences) {
    const { id, start, spelling, snippet, definition } = occurrence;
    const local = id.startsWith('[');
    if (!definition) {
      references.push({ id, name: spelling || id, local, offset: start.offset,
        line: start.line, column: start.column, snippet });
      continue;
    }
    if (definitions.has(id)) continue;
    const info = symbols.get(id);
    const extent = occurrence.enclosing ?? occurrence;
    const kind = typeof info?.kind === 'string' ? info.kind.toLowerCase() : kinds[info?.kind ?? 0];
    definitions.set(id, {
      id,
      name: info?.displayName || spelling || info?.symbol || id,
      kind: kind ?? (/\([^)]*\)\.$/.test(id) ? 'method' : 'symbol'),
      signature: info?.signatureDocumentation?.text || snippet,
      docstring: info?.documentation?.join('\n\n') ?? '',
      exported: !local,
      nameOffset: start.offset,
      startOffset: extent.start.offset,
      endOffset: extent.end.offset,
      startLine: extent.start.line,
      endLine: Math.max(extent.start.line, extent.end.line - Number(extent.end.column === 1)),
    });
  }

  return {
    path, lang, hash, mtime, lines,
    definitions: [...definitions.values()],
    references,
    symbols: [...symbols.keys()].sort(compare),
    relationships: [...symbols].flatMap(([id, info]) =>
      (info.relationships ?? []).filter((rel) => rel.symbol).map((rel) => ({
        id, target: symbolKey(path, rel.symbol), reference: rel.isReference === true,
        implementation: rel.isImplementation === true,
        typeDefinition: rel.isTypeDefinition === true, definition: rel.isDefinition === true,
      }))),
  };
}

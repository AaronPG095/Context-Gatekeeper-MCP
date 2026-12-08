import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { decodeScip, type ScipDocument, type ScipRelationship, type ScipSymbol } from './scip-protobuf.js';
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

export function readScipIndex(rootDir: string, file: string): ImportDocument[] {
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
  return snapshot;
}

export type ScipSnapshot = ReturnType<typeof readScipIndex>;

const kinds: Record<number, string> = {
  7: 'class', 8: 'constant', 9: 'constructor', 11: 'enum', 15: 'field', 17: 'function',
  21: 'interface', 26: 'method', 66: 'method',
};

/** Apply one compiler snapshot inside the SymbolStore write transaction. */
export function writeScipSnapshot(db: DatabaseSync, documents: ScipSnapshot, astVersion: number): void {
  db.exec(`
    DELETE FROM symbol_refs WHERE ts_binding = 'scip';
    DELETE FROM symbols WHERE id IN (SELECT symbol_id FROM scip_symbols WHERE added = 1);
    DELETE FROM scip_symbols;
  `);
  const previous = db.prepare('SELECT f.id, f.rel_path FROM files f JOIN scip_files sf ON sf.file_id = f.id').all();
  const importedPaths = new Set(documents.map(({ path }) => path));
  const deleteFile = db.prepare('DELETE FROM files WHERE id = ?');
  for (const { id, rel_path } of previous) if (!importedPaths.has(String(rel_path))) deleteFile.run(id);

  const fileByPath = db.prepare('SELECT id, sha256 FROM files WHERE rel_path = ?');
  const scipOnly = db.prepare('SELECT 1 FROM scip_files WHERE file_id = ?');
  const addFile = db.prepare(`INSERT INTO files (rel_path, lang, sha256, mtime_ms, line_count, indexed_at, ast_version)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  const markFile = db.prepare('INSERT INTO scip_files VALUES (?)');
  const findSymbol = db.prepare(`SELECT id, name FROM symbols WHERE file_id = ? AND ts_name_offset = ?
    AND name = ? ORDER BY id LIMIT 2`);
  const addSymbol = db.prepare(`INSERT INTO symbols (file_id, name, qualified_name, kind, signature, docstring,
    is_exported, start_line, end_line, ts_name_offset, ts_start_offset, ts_end_offset)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const mapSymbol = db.prepare('INSERT INTO scip_symbols VALUES (?, ?, ?, ?)');
  const addRelationship = db.prepare(`INSERT INTO scip_relationships VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET reference = max(reference, excluded.reference),
      implementation = max(implementation, excluded.implementation),
      type_definition = max(type_definition, excluded.type_definition), definition = max(definition, excluded.definition)`);
  const fileIds = new Map<string, number>();
  const targets = new Map<string, Map<number, string>>();
  const aliases = new Map<string, Set<string>>();

  for (const doc of documents) {
    let existing = fileByPath.get(doc.path);
    if (existing && existing.sha256 !== doc.hash) {
      if (!scipOnly.get(existing.id)) throw new Error(`Source changed during SCIP import: ${doc.path}`);
      deleteFile.run(existing.id);
      existing = undefined;
    }
    const file = existing ?? addFile.get(doc.path, doc.lang, doc.hash, doc.mtime, doc.lines, Date.now(), astVersion)!;
    const fileId = Number(file.id);
    if (!existing) markFile.run(fileId);
    fileIds.set(doc.path, fileId);
    const defined = new Set<string>();
    for (const o of doc.occurrences) {
      if (!o.definition || defined.has(o.id)) continue;
      defined.add(o.id);
      const info = doc.symbols.get(o.id);
      const name = info?.displayName || o.spelling || info?.symbol || o.id;
      const candidates = findSymbol.all(fileId, o.start.offset, name);
      const match = candidates.length === 1 ? candidates[0] : undefined;
      const extent = o.enclosing ?? o;
      const kind = typeof info?.kind === 'string' ? info.kind.toLowerCase() : kinds[info?.kind ?? 0];
      const symbolId = match ? Number(match.id) : Number(addSymbol.run(
        fileId, name, o.id, kind ?? (/\([^)]*\)\.$/.test(o.id) ? 'method' : 'symbol'),
        info?.signatureDocumentation?.text || o.snippet, info?.documentation?.join('\n\n') ?? '',
        Number(!o.id.startsWith('[')), extent.start.line,
        Math.max(extent.start.line, extent.end.line - Number(extent.end.column === 1)),
        o.start.offset, extent.start.offset, extent.end.offset,
      ).lastInsertRowid);
      mapSymbol.run(fileId, o.id, symbolId, Number(!match));
      const entries = targets.get(o.id) ?? new Map<number, string>();
      entries.set(symbolId, name);
      targets.set(o.id, entries);
    }
    for (const [id, info] of [...doc.symbols].sort(([a], [b]) => compare(a, b))) {
      if (!defined.has(id)) mapSymbol.run(fileId, id, null, 0);
      for (const rel of info.relationships ?? []) {
        if (!rel.symbol) continue;
        const target = symbolKey(doc.path, rel.symbol);
        const flag = (key: keyof ScipRelationship) => Number(rel[key] === true);
        addRelationship.run(fileId, id, target, flag('isReference'), flag('isImplementation'),
          flag('isTypeDefinition'), flag('isDefinition'));
        if (rel.isDefinition) {
          const definitions = aliases.get(id) ?? new Set<string>();
          definitions.add(target);
          aliases.set(id, definitions);
        }
      }
    }
  }

  const astSite = db.prepare(`SELECT r.id, r.call_offset, r.scoped_only FROM symbol_refs r
    WHERE r.file_id = ? AND r.line_no = ? AND coalesce(r.callee_col, r.col_no) = ?
      AND r.ts_binding IS NOT 'scip'`);
  const addRef = db.prepare(`INSERT INTO symbol_refs (file_id, symbol_name, line_no, col_no, snippet, scoped_only,
    ts_binding, ts_offset, call_offset, target_symbol_id) VALUES (?, ?, ?, ?, ?, ?, 'scip', ?, ?, ?)`);
  const override = db.prepare('INSERT INTO scip_overrides VALUES (?, ?)');
  for (const doc of documents) {
    const fileId = fileIds.get(doc.path)!;
    const seen = new Set<string>();
    for (const o of doc.occurrences) {
      if (o.definition) continue;
      const key = JSON.stringify([o.start.offset, o.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      const definitions = new Map<number, string>();
      const visited = new Set<string>();
      const pending = [o.id];
      for (const id of pending) {
        if (visited.has(id)) continue;
        visited.add(id);
        for (const [target, name] of targets.get(id) ?? []) definitions.set(target, name);
        for (const alias of aliases.get(id) ?? []) pending.push(alias);
      }
      const sites = astSite.all(fileId, o.start.line, o.start.column);
      const [target, name] = definitions.size === 1 ? [...definitions][0] : [null, o.spelling || o.id];
      const call = target !== null ? sites.find((site) => site.call_offset !== null)?.call_offset ?? null : null;
      const visibleByName = sites.length ? sites.some((site) => site.scoped_only === 0) : !o.id.startsWith('[');
      const { lastInsertRowid } = addRef.run(
        fileId, name, o.start.line, o.start.column, o.snippet, Number(target === null || !visibleByName),
        o.start.offset, call, target,
      );
      if (target !== null) {
        for (const site of sites) override.run(site.id, lastInsertRowid);
      }
    }
  }
}

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sha256, symbolSpan } from '../ast/symbol-span.js';
import {
  AST_INDEX_VERSION,
  normalizeRelPath,
  type SymbolSearchHit,
  type SymbolStore,
} from '../store/symbols.js';
import { budgetPage } from './response-budget.js';

export interface ReadSymbolInput {
  rootDir: string;
  file: string;
  symbol: string;
  includeDeps?: boolean;
  cursor?: string;
}

export interface ReadSymbolResult {
  file: string;
  symbol: string;
  start_line: number;
  end_line: number;
  hash: string;
  content: string;
  continuation?: string;
}

export interface ReadSymbolsInput {
  rootDir: string;
  file: string;
  symbols: string[];
  includeDeps?: boolean;
  cursor?: string;
}

export interface ReadSymbolsResult {
  file: string;
  items: ReadSymbolResult[];
  dependencies: SymbolSearchHit[];
  content: string;
  text: string;
  continuation?: string;
}

const CURSOR_FORMAT = /^(\d+)\.([a-f0-9]{64})\.([a-f0-9]{64})$/;
const STALE_CURSOR = 'Stale read_symbol cursor. Restart the read without a cursor.';

class StaleFileIndexError extends Error {
  constructor(file: string, cause?: unknown) {
    super(`Stale AST index for "${file}". Retry read_symbol after refreshing the index.`, { cause });
  }
}

/**
 * Reads the exact source lines for a single symbol (`Name` or `Parent.Name`)
 * from `file` using its indexed line range in `store`.
 */
export function readSymbol(
  store: SymbolStore,
  input: ReadSymbolInput,
): ReadSymbolResult {
  const batch = readSymbols(store, {
    rootDir: input.rootDir,
    file: input.file,
    symbols: [input.symbol],
    includeDeps: input.includeDeps,
    cursor: input.cursor,
  });
  if (input.includeDeps) {
    return { ...batch.items[0], content: batch.content, ...(batch.continuation && { continuation: batch.continuation }) };
  }
  return batch.continuation
    ? { ...batch.items[0], continuation: batch.continuation }
    : batch.items[0];
}

/**
 * Reads exact source bodies for one or more symbols in `file` with a single
 * disk read, optionally appending 1-hop callee/type signatures.
 */
export function readSymbols(
  store: SymbolStore,
  input: ReadSymbolsInput,
): ReadSymbolsResult {
  return store.readSnapshot(() => readIndexedSymbols(store, input));
}

export async function readSymbolsWithRefresh(
  store: SymbolStore,
  input: ReadSymbolsInput,
  refreshFile: (file: string) => Promise<void>,
): Promise<ReadSymbolsResult> {
  try {
    return readSymbols(store, input);
  } catch (error) {
    if (!(error instanceof StaleFileIndexError)) throw error;
  }
  const file = normalizeRelPath(input.file);
  try {
    await refreshFile(file);
  } catch (error) {
    throw new StaleFileIndexError(file, error);
  }
  return readSymbols(store, input);
}

function readIndexedSymbols(store: SymbolStore, input: ReadSymbolsInput): ReadSymbolsResult {
  const file = normalizeRelPath(input.file);
  if (input.symbols.length === 0) {
    throw new Error('At least one symbol name must be provided.');
  }

  const cursor = input.cursor === undefined ? undefined : CURSOR_FORMAT.exec(input.cursor);
  if (cursor === null) throw new Error('Invalid read_symbol cursor.');

  const indexed = store.getFileMeta(file);
  if (!indexed) {
    if (cursor) throw new Error(STALE_CURSOR);
    throw new Error(`Symbol "${input.symbols[0]}" not found in "${file}"`);
  }

  const fullPath = resolve(input.rootDir, file);
  let raw: Buffer;
  try {
    raw = readFileSync(fullPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
      if (cursor) throw new Error(STALE_CURSOR);
      throw new StaleFileIndexError(file, error);
    }
    throw error;
  }
  const sourceHash = sha256(raw);
  if (cursor && cursor[2] !== sourceHash) throw new Error(STALE_CURSOR);
  if (indexed.ast_version !== AST_INDEX_VERSION || indexed.sha256 !== sourceHash) {
    if (cursor) throw new Error(STALE_CURSOR);
    throw new StaleFileIndexError(file);
  }

  const found = input.symbols.map((name) => {
    const sym = store.findSymbolInFile(file, name);
    if (!sym) {
      if (cursor) throw new Error(STALE_CURSOR);
      throw new Error(`Symbol "${name}" not found in "${file}"`);
    }
    return sym;
  });

  const source = raw.toString('utf8');
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');

  const items: ReadSymbolResult[] = found.map((sym) => {
    const slice = rawLines.slice(sym.start_line - 1, sym.end_line);
    const numbered = slice.map((text, idx) => `L${sym.start_line + idx}: ${text}`);
    const span = symbolSpan(source, sym);
    return {
      file,
      symbol: sym.qualified_name,
      start_line: sym.start_line,
      end_line: sym.end_line,
      hash: sha256(span ? source.slice(span.start, span.end) : slice.join('\n')),
      content: numbered.join('\n'),
    };
  });

  const separator = '\n---\n';
  let body = '';
  const itemRanges = items.map((item) => {
    if (body) body += separator;
    const sectionStart = body.length;
    body += `## ${item.symbol} (L${item.start_line}-L${item.end_line}) hash=${item.hash}${store.memoryTags(file, item.symbol)}\n`;
    const start = body.length;
    body += item.content;
    return { item, sectionStart, start, end: body.length };
  });

  const dependencyRanges: Array<{ hit: SymbolSearchHit; start: number; end: number }> = [];
  if (input.includeDeps) {
    const ownDeclarations = new Set(found.map((s) => JSON.stringify([file, s.qualified_name, s.start_line])));
    const depMap = new Map<string, SymbolSearchHit>();
    for (const sym of found) {
      const hits = store.getOneHopDependencies(file, sym.start_line, sym.end_line, 15, sym);
      for (const hit of hits) {
        const key = JSON.stringify([hit.rel_path, hit.qualified_name, hit.start_line]);
        if (ownDeclarations.has(key)) continue;
        if (!depMap.has(key)) depMap.set(key, hit);
      }
    }
    if (depMap.size > 0) {
      body += `${separator}## Dependencies (1-hop)`;
      for (const hit of depMap.values()) {
        body += '\n';
        const start = body.length;
        body += `  ${hit.rel_path}:L${hit.start_line} [${hit.kind}] ${hit.signature}`;
        dependencyRanges.push({ hit, start, end: body.length });
      }
    }
  }

  const layoutHash = sha256(JSON.stringify([fullPath, input.symbols, !!input.includeDeps, body]));
  if (cursor && cursor[3] !== layoutHash) throw new Error(STALE_CURSOR);
  const offset = cursor ? Number(cursor[1]) : 0;
  if (cursor && (!Number.isSafeInteger(offset) || offset <= 0 || offset >= body.length)) {
    throw new Error('Invalid read_symbol cursor offset.');
  }

  const prefix = file.length <= 1024 ? `${file}:\n` : 'Source:\n';
  const cursorAt = (end: number) => `${end}.${sourceHash}.${layoutHash}`;
  const { end, footer } = budgetPage(body, offset, prefix, (end) =>
    `\n... (continue read_symbol with the same arguments and cursor="${cursorAt(end)}")`,
  );
  const content = body.slice(offset, end) + footer;
  const pageItems = itemRanges
    .filter((range) => range.sectionStart < end && range.end > offset)
    .map(({ item, start, end: itemEnd }) => ({
      ...item,
      content: body.slice(Math.max(start, offset), Math.min(itemEnd, end)),
    }));

  return {
    file,
    items: pageItems,
    dependencies: dependencyRanges
      .filter((range) => range.start >= offset && range.end <= end)
      .map((range) => range.hit),
    content,
    text: prefix + content,
    ...(footer ? { continuation: cursorAt(end) } : {}),
  };
}

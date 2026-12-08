import { randomUUID } from 'node:crypto';
import {
  closeSync, fchmodSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { indexFile } from '../ast/indexer.js';
import { sha256, symbolSpan } from '../ast/symbol-span.js';
import { AST_INDEX_VERSION, normalizeRelPath, type FileRecord, type SymbolStore } from '../store/symbols.js';

export interface EditSymbolInput {
  rootDir: string;
  file: string;
  symbol: string;
  expectedHash: string;
  replacement: string;
}

const pendingEdits = new WeakMap<SymbolStore, Promise<void>>();
type RefreshFile = (file: string) => Promise<void>;

/** Replace the indexed declaration node, then refresh only its file. */
export async function editSymbol(
  store: SymbolStore,
  input: EditSymbolInput,
  refreshFile: RefreshFile = (file) => indexFile(store, input.rootDir, file),
): Promise<void> {
  // Serialize edits through the index refresh so concurrent requests see the completed snapshot.
  const pending = (pendingEdits.get(store)?.catch(() => {}) ?? Promise.resolve())
    .then(() => applyEdit(store, input, refreshFile));
  pendingEdits.set(store, pending);
  try {
    await pending;
  } finally {
    if (pendingEdits.get(store) === pending) pendingEdits.delete(store);
  }
}

async function applyEdit(store: SymbolStore, input: EditSymbolInput, refreshFile: RefreshFile): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(input.expectedHash)) throw new Error('Invalid expected_hash.');
  const file = normalizeRelPath(input.file);
  const root = realpathSync.native(input.rootDir);
  const path = resolve(root, file);
  if (!file || file === '..' || file.startsWith('../') || normalizeRelPath(relative(root, path)) !== file) {
    throw new Error('Provide a workspace-relative file path.');
  }
  const checkedStat = () => {
    const info = lstatSync(path);
    if (!info.isFile() || realpathSync.native(path) !== path) {
      throw new Error(`Cannot edit non-regular or symlinked file "${file}".`);
    }
    return info;
  };

  checkedStat();
  const indexed = store.getFileMeta(file);
  if (!indexed) throw new Error(`File "${file}" is not indexed.`);
  const matchesIndex = (meta: FileRecord | undefined, hash: string) =>
    meta?.ast_version === AST_INDEX_VERSION && meta.sha256 === hash;
  if (!matchesIndex(indexed, sha256(readFileSync(path)))) await refreshFile(file);

  const original = checkedStat();
  const raw = readFileSync(path);
  const replacement = store.readSnapshot(() => {
    if (!matchesIndex(store.getFileMeta(file), sha256(raw))) {
      throw new Error('Source changed during edit preparation. Retry read_symbol.');
    }
    const source = raw.toString('utf8');
    if (!Buffer.from(source).equals(raw)) throw new Error('Cannot edit a file with invalid UTF-8.');
    const symbol = store.findSymbolInFile(file, input.symbol);
    if (!symbol) throw new Error(`Symbol "${input.symbol}" not found in "${file}".`);
    const span = symbolSpan(source, symbol);
    if (!span) throw new Error(`Symbol "${input.symbol}" has no editable AST span.`);
    if (sha256(source.slice(span.start, span.end)) !== input.expectedHash) {
      throw new Error('Symbol hash mismatch. Read the symbol again before editing.');
    }
    return source.slice(0, span.start) + input.replacement + source.slice(span.end);
  });

  replaceAtomically(path, replacement, original.mode & 0o777, () => {
    const current = checkedStat();
    if (current.ino !== original.ino || current.dev !== original.dev || current.mode !== original.mode ||
        !readFileSync(path).equals(raw)) {
      throw new Error('Source changed during edit. Retry read_symbol.');
    }
  });

  try {
    await refreshFile(file);
    if (!matchesIndex(store.getFileMeta(file), sha256(replacement))) {
      throw new Error('The index does not match the written content.');
    }
  } catch (cause) {
    throw new Error(`Edited "${file}", but its index refresh failed. Run read_symbol to refresh it.`, { cause });
  }
}

function replaceAtomically(path: string, replacement: string, mode: number, confirmCurrent: () => void): void {
  const temporary = join(dirname(path), `.contextplane-${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', mode);
  let renamed = false;
  try {
    try {
      writeFileSync(fd, replacement);
      if (process.platform !== 'win32') fchmodSync(fd, mode);
    } finally {
      closeSync(fd);
    }
    confirmCurrent();
    renameSync(temporary, path);
    renamed = true;
  } finally {
    if (!renamed) unlinkSync(temporary);
  }
}

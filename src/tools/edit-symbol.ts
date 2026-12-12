import { randomUUID } from 'node:crypto';
import {
  closeSync, fchmodSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
  type Stats,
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

interface PreparedEdit {
  input: EditSymbolInput;
  file: string;
  path: string;
  original: Stats;
  raw: Buffer;
  start: number;
  end: number;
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

/** Apply several symbol replacements as one recoverable operation. */
export async function editSymbols(
  store: SymbolStore,
  edits: EditSymbolInput[],
  verify?: () => Promise<void>,
): Promise<void> {
  const pending = (pendingEdits.get(store)?.catch(() => {}) ?? Promise.resolve())
    .then(() => applyEdits(store, edits, verify));
  pendingEdits.set(store, pending);
  try {
    await pending;
  } finally {
    if (pendingEdits.get(store) === pending) pendingEdits.delete(store);
  }
}

async function applyEdits(
  store: SymbolStore,
  edits: EditSymbolInput[],
  verify?: () => Promise<void>,
): Promise<void> {
  if (!edits.length) throw new Error('Provide at least one edit.');
  const prepared: PreparedEdit[] = [];
  const refreshers = new Map<string, RefreshFile>();

  // Refresh stale snapshots before deriving any spans, then validate all hashes
  // against one store snapshot before staging a single write.
  for (const input of edits) {
    const target = resolveTarget(input);
    if (!/^[a-f0-9]{64}$/.test(input.expectedHash)) throw new Error('Invalid expected_hash.');
    const info = checkedFileStat(target.path, target.file);
    const indexed = store.getFileMeta(target.file);
    if (!indexed) throw new Error(`File "${target.file}" is not indexed.`);
    const refresh = (file: string) => indexFile(store, input.rootDir, file);
    refreshers.set(target.path, refresh);
    if (indexed.ast_version !== AST_INDEX_VERSION || indexed.sha256 !== sha256(readFileSync(target.path))) {
      await refresh(target.file);
    }
    prepared.push({
      input, ...target, original: info, raw: readFileSync(target.path), start: 0, end: 0,
    });
  }

  const seen = new Set<string>();
  store.readSnapshot(() => {
    for (const edit of prepared) {
      const key = `${edit.path}\0${edit.input.symbol}`;
      if (seen.has(key)) throw new Error(`Duplicate edit for "${edit.input.symbol}" in "${edit.file}".`);
      seen.add(key);
      if (!store.getFileMeta(edit.file) || store.getFileMeta(edit.file)!.sha256 !== sha256(edit.raw) ||
          store.getFileMeta(edit.file)!.ast_version !== AST_INDEX_VERSION) {
        throw new Error('Source changed during edit preparation. Retry read_symbol.');
      }
      const source = edit.raw.toString('utf8');
      if (!Buffer.from(source).equals(edit.raw)) throw new Error('Cannot edit a file with invalid UTF-8.');
      const symbol = store.findSymbolInFile(edit.file, edit.input.symbol);
      if (!symbol) throw new Error(`Symbol "${edit.input.symbol}" not found in "${edit.file}".`);
      const span = symbolSpan(source, symbol);
      if (!span) throw new Error(`Symbol "${edit.input.symbol}" has no editable AST span.`);
      if (sha256(source.slice(span.start, span.end)) !== edit.input.expectedHash) {
        throw new Error('Symbol hash mismatch. Read the symbol again before editing.');
      }
      edit.start = span.start;
      edit.end = span.end;
    }
  });

  const byPath = new Map<string, PreparedEdit[]>();
  for (const edit of prepared) {
    const group = byPath.get(edit.path) ?? [];
    for (const other of group) {
      if (edit.start < other.end && other.start < edit.end) {
        throw new Error(`Overlapping edits for "${edit.file}".`);
      }
    }
    group.push(edit);
    byPath.set(edit.path, group);
  }
  const writes = [...byPath].map(([path, group]) => {
    const original = group[0].raw.toString('utf8');
    const replacement = [...group].sort((a, b) => b.start - a.start)
      .reduce((source, edit) => source.slice(0, edit.start) + edit.input.replacement + source.slice(edit.end), original);
    return { path, file: group[0].file, original: group[0].raw, mode: group[0].original.mode & 0o777, replacement };
  });

  const staged: Array<{ path: string; temporary: string; installed: Stats }> = [];
  const committed: Array<{ path: string; file: string; original: Buffer; replacement: Buffer; installed: Stats }> = [];
  try {
    for (const write of writes) {
      const temporary = stageAtomically(write.path, write.replacement, write.mode);
      staged.push({ path: write.path, temporary, installed: checkedFileStat(temporary, write.file) });
    }
    for (const [index, write] of writes.entries()) {
      confirmUnchanged(write.path, write.file, prepared.find((item) => item.path === write.path)!);
      renameSync(staged[index].temporary, write.path);
      committed.push({
        path: write.path, file: write.file, original: write.original, replacement: Buffer.from(write.replacement),
        installed: staged[index].installed,
      });
    }
    for (const write of writes) {
      await refreshers.get(write.path)!(write.file);
      if (store.getFileMeta(write.file)?.sha256 !== sha256(write.replacement)) {
        throw new Error(`The index does not match the written content for "${write.file}".`);
      }
    }
    await verify?.();
    for (const write of writes) {
      if (!readFileSync(write.path).equals(Buffer.from(write.replacement)) ||
          store.getFileMeta(write.file)?.sha256 !== sha256(write.replacement) ||
          store.getFileMeta(write.file)?.ast_version !== AST_INDEX_VERSION) {
        throw new Error(`Verification changed "${write.file}" or left its index stale.`);
      }
    }
  } catch (cause) {
    const rollbackErrors: unknown[] = [];
    const incompletePaths = new Set<string>();
    for (const write of [...committed].reverse()) {
      try {
        const current = checkedFileStat(write.path, write.file);
        if (current.dev !== write.installed.dev || current.ino !== write.installed.ino ||
            !readFileSync(write.path).equals(write.replacement)) {
          incompletePaths.add(write.file);
          continue;
        }
        replaceAtomically(write.path, write.original.toString('utf8'), current.mode & 0o777, () => {
          const confirm = checkedFileStat(write.path, write.file);
          if (confirm.dev !== current.dev || confirm.ino !== current.ino ||
              !readFileSync(write.path).equals(write.replacement)) {
            throw new Error(`Source changed during rollback of "${write.file}".`);
          }
        });
      } catch (error) {
        incompletePaths.add(write.file);
        rollbackErrors.push(error);
      }
    }
    // Refresh only files touched by this operation; indexFile updates one
    // file at a time and leaves unrelated concurrent index changes untouched.
    for (const write of committed) {
      try { await refreshers.get(write.path)!(write.file); }
      catch (error) {
        incompletePaths.add(write.file);
        rollbackErrors.push(error);
      }
    }
    for (const item of staged) {
      try { unlinkSync(item.temporary); } catch { /* It may already have been renamed. */ }
    }
    if (incompletePaths.size) {
      const causeText = cause instanceof Error ? cause.message : String(cause);
      throw new AggregateError(
        [cause, ...rollbackErrors],
        `Batch edit failed; rollback was incomplete for ${[...incompletePaths].join(', ')}. Original cause: ${causeText}`,
      );
    }
    throw cause;
  }
  for (const item of staged) {
    try { unlinkSync(item.temporary); } catch { /* It may already have been renamed. */ }
  }
}

async function applyEdit(store: SymbolStore, input: EditSymbolInput, refreshFile: RefreshFile): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(input.expectedHash)) throw new Error('Invalid expected_hash.');
  const { file, path } = resolveTarget(input);
  checkedFileStat(path, file);
  const indexed = store.getFileMeta(file);
  if (!indexed) throw new Error(`File "${file}" is not indexed.`);
  const matchesIndex = (meta: FileRecord | undefined, hash: string) =>
    meta?.ast_version === AST_INDEX_VERSION && meta.sha256 === hash;
  if (!matchesIndex(indexed, sha256(readFileSync(path)))) await refreshFile(file);

  const original = checkedFileStat(path, file);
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
    const current = checkedFileStat(path, file);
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
  const temporary = stageAtomically(path, replacement, mode);
  let renamed = false;
  try {
    confirmCurrent();
    renameSync(temporary, path);
    renamed = true;
  } finally {
    if (!renamed) unlinkSync(temporary);
  }
}

function resolveTarget(input: EditSymbolInput): { file: string; path: string } {
  const file = normalizeRelPath(input.file);
  const root = realpathSync.native(input.rootDir);
  const path = resolve(root, file);
  if (!file || file === '..' || file.startsWith('../') || normalizeRelPath(relative(root, path)) !== file) {
    throw new Error('Provide a workspace-relative file path.');
  }
  return { file, path };
}

function checkedFileStat(path: string, file: string): Stats {
  const info = lstatSync(path);
  if (!info || !info.isFile() || realpathSync.native(path) !== path) {
    throw new Error(`Cannot edit non-regular or symlinked file "${file}".`);
  }
  return info;
}

function confirmUnchanged(path: string, file: string, edit: PreparedEdit): void {
  const current = checkedFileStat(path, file);
  if (current.ino !== edit.original.ino || current.dev !== edit.original.dev || current.mode !== edit.original.mode ||
      !readFileSync(path).equals(edit.raw)) {
    throw new Error('Source changed during edit. Retry read_symbol.');
  }
}

function stageAtomically(path: string, replacement: string, mode: number): string {
  const temporary = join(dirname(path), `.contextplane-${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', mode);
  let closed = false;
  try {
    writeFileSync(fd, replacement);
    if (process.platform !== 'win32') fchmodSync(fd, mode);
    closeSync(fd);
    closed = true;
    return temporary;
  } catch (error) {
    if (!closed) closeSync(fd);
    try { unlinkSync(temporary); } catch { /* Preserve the original staging error. */ }
    throw error;
  }
}

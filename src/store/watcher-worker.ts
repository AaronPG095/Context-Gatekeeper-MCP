import { watch } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';
import type Parser from 'web-tree-sitter';
import { invalidatesLanguageIndex } from '../ast/binding-resolver.js';
import { DEFAULT_IGNORED_DIRS, indexWatchedPath, indexWorkspace } from '../ast/indexer.js';
import { detectLanguage, type SupportedLang } from '../ast/parser.js';
import { openDatabase } from './db.js';
import { normalizeRelPath, SymbolStore } from './symbols.js';

const DEBOUNCE_MS = 10;
const port = parentPort!;
const { rootDir, dbPath } = workerData as { rootDir: string; dbPath: string };
const db = openDatabase(dbPath);
const store = new SymbolStore(db);
const parsers = new Map<SupportedLang, Parser>();
const pending = new Map<string, { timer: NodeJS.Timeout; renamed: boolean }>();
let queue = Promise.resolve();
let closing = false;

function enqueue(work: () => Promise<unknown>, onError: (message: string) => void): void {
  queue = queue.then(async () => {
    if (closing) return;
    await setImmediate();
    if (!closing) await work();
  }).catch((error: unknown) => onError(String(error)));
}

function refresh(path: string, verifyCasing = true): Promise<unknown> {
  if (path === '.git') {
    const generation = store.getGeneration();
    const history = store.historyDelta(rootDir);
    if (history) store.commitSnapshot(generation, { history });
    return Promise.resolve();
  }
  return path && !affectsModuleIndex(path)
    ? indexWatchedPath(store, rootDir, path, parsers, verifyCasing)
    : indexWorkspace(store, rootDir, parsers);
}

function affectsModuleIndex(path: string): boolean {
  return path === '.gitignore' || invalidatesLanguageIndex(path);
}

async function reconcile(path: string, verifyCasing = true): Promise<void> {
  try {
    await refresh(path, verifyCasing);
  } catch {
    // A rename or a concurrent index writer can invalidate a snapshot in flight.
    await setImmediate();
    if (!closing) await refresh(path, verifyCasing);
  }
}

const watcher = watch(rootDir, { recursive: true }, (event, file) => {
  const changed = normalizeRelPath(file ?? '');
  // Coalesce ref updates without rescanning sources or reacting to Git objects.
  const path = /^\.git\/(HEAD$|packed-refs$|refs\/heads\/)/.test(changed) ? '.git' : changed;
  if (path !== '.git') {
    if (path.split('/').some((part) => DEFAULT_IGNORED_DIRS.has(part))) return;
    if (event === 'change' && path && !affectsModuleIndex(path) && !detectLanguage(path)) return;
  }
  const previous = pending.get(path);
  clearTimeout(previous?.timer);
  const renamed = event === 'rename' || previous?.renamed === true;
  const timer = setTimeout(() => {
    pending.delete(path);
    enqueue(() => reconcile(path, renamed), fail);
  }, DEBOUNCE_MS);
  pending.set(path, { timer, renamed });
});

function close(): void {
  if (closing) return;
  closing = true;
  watcher.close();
  for (const { timer } of pending.values()) clearTimeout(timer);
  void queue.finally(() => {
    for (const parser of parsers.values()) parser.delete();
    db.close();
    port.close();
  });
}

function fail(message: string): void {
  port.postMessage({ type: 'fatal', message });
  close();
}

watcher.on('error', (error) => {
  fail(error.message);
});

enqueue(async () => {
  await refresh('');
  port.postMessage({ type: 'ready' });
}, fail);

port.on('message', (request: { type: 'refresh'; id: number; file: string } | { type: 'close' }) => {
  if (request.type === 'close') {
    close();
    return;
  }
  enqueue(async () => {
    await reconcile(request.file);
    port.postMessage({ type: 'refreshed', id: request.id });
  }, (error) => port.postMessage({ type: 'refreshed', id: request.id, error }));
});

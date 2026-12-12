import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { readSymbols } from '../src/tools/read-symbol.js';
import { repoMap } from '../src/tools/repo-map.js';

let rootDir: string;
let db: ReturnType<typeof openDatabase>;
let store: SymbolStore;
const write = (file: string, text: string) => writeFileSync(join(rootDir, file), text);
const git = (...args: string[]) => execFileSync('git', [
  '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', ...args,
], { cwd: rootDir, stdio: 'ignore' });
const read = (symbol: string) => readSymbols(store, { rootDir, file: 'a.ts', symbols: [symbol] });

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'temporal-'));
  db = openDatabase(':memory:');
  store = new SymbolStore(db);
  write('a.ts', 'export function alpha() {}\nexport function beta() {}');
});
afterEach(() => {
  db.close();
  rmSync(rootDir, { recursive: true, force: true });
});

it('tracks churn and repeated pairs across refreshes without double counting', async () => {
  git('init', '-q');
  for (let i = 0; i < 5; i++) {
    write('a.ts', 'export function alpha() { return ' + i + '; }');
    write('with space.ts', 'export const value = ' + i);
    git('add', '.');
    git('commit', '-qm', 'change');
    if (i === 1) {
      await indexWorkspace(store, rootDir);
      expect(store.temporalRisk('a.ts').churn).toBe(2);
    }
  }
  await indexWorkspace(store, rootDir);
  expect(store.temporalRisk('a.ts')).toEqual({ churn: 5, coupled: { path: 'with space.ts', changes: 5 } });
  expect(read('alpha').text).toContain('[churn:high] [coupled:5]');
  const map = repoMap(store).content;
  expect(map).toContain('a.ts (1L) [churn:high]');
  await indexWorkspace(store, rootDir);
  expect(repoMap(store).content).toBe(map);
  expect(store.historyDelta(rootDir)).toBeUndefined();
  git('checkout', '-q', '--detach', 'HEAD~3');
  await indexWorkspace(store, rootDir);
  expect(store.temporalRisk('a.ts').churn).toBe(2);
}, 20000);

it('refreshes history on a commit while watching', async () => {
  const { WorkspaceWatcher } = await import('../dist/src/store/watcher.js');
  git('init', '-q');
  git('add', 'a.ts');
  git('commit', '-qm', 'initial');
  const dbPath = join(rootDir, '.contextplane', 'index.db');
  const disk = openDatabase(dbPath);
  const watched = new SymbolStore(disk);
  const watcher = new WorkspaceWatcher(rootDir, dbPath);
  try {
    await watcher.ready;
    expect(watched.temporalRisk('a.ts').churn).toBe(1);
    write('a.ts', 'export function alpha() {}');
    git('commit', '-qam', 'second');
    await vi.waitFor(() => expect(watched.temporalRisk('a.ts').churn).toBe(2), { timeout: 8000 });
  } finally {
    await watcher.close();
    disk.close();
  }
}, 20000);

it('resolves explicit relative paths from the document directory', async () => {
  mkdirSync(join(rootDir, 'src'));
  write('src/CONTEXT.md', '[source](./a.ts)');
  write('src/a.ts', 'export function alpha() {}');
  await indexWorkspace(store, rootDir);
  expect(store.memoryTags('src/a.ts')).toBe(' [context]');
  expect(store.memoryTags('a.ts')).toBe('');
});

it('links paths and symbols without Git, refreshing edited and deleted documents', async () => {
  mkdirSync(join(rootDir, 'docs/adr'), { recursive: true });
  await indexWorkspace(store, rootDir);
  const original = read('alpha').items[0];
  expect(store.temporalRisk('a.ts').churn).toBe(0);
  write('CONTEXT.md', 'See `a.ts`.');
  write('docs/adr/004-storage.md', 'Use [alpha](../../a.ts#alpha)');
  write('docs/lessons.md', 'Preserve `alpha`.');
  await indexWorkspace(store, rootDir);
  expect(read('alpha').items[0]).toEqual(original);
  expect(read('alpha').text).toContain('[ADR-004] [context] [lessons]');
  expect(read('beta').text).toContain('[context]');
  expect(read('beta').text).not.toMatch(/ADR|lessons/);
  expect(repoMap(store, { path: 'a.ts' }).content).toContain('[ADR-004] [context] [lessons]');
  expect(repoMap(store, { query: 'alpha' }).content).toContain('[ADR-004]');
  write('docs/lessons.md', 'Preserve `beta`.');
  rmSync(join(rootDir, 'docs/adr/004-storage.md'));
  await indexWorkspace(store, rootDir);
  expect(read('alpha').text).not.toMatch(/ADR|lessons/);
  expect(read('beta').text).toContain('[lessons]');
});

import { mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import * as parser from '../src/ast/parser.js';
import { createGatekeeperServer } from '../src/server.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { readSymbol } from '../src/tools/read-symbol.js';

describe('AST snapshot consistency', () => {
  let root: string;
  const dbs: Array<ReturnType<typeof openDatabase>> = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cgk-snapshot-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const db of dbs.splice(0)) db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function openStore(path = ':memory:') {
    const db = openDatabase(path);
    dbs.push(db);
    return { db, store: new SymbolStore(db) };
  }

  it.each([false, true])('refreshes shifted lines inside the TTL (preserved mtime: %s)', async (preserveMtime) => {
    const file = 'source.ts';
    const path = join(root, file);
    const body = [
      'export function target() {',
      ...Array.from({ length: 150 }, () => `  void "${'x'.repeat(90)}";`),
      '}',
      '',
    ].join('\n');
    const padding = '// padding\n';
    const neighbor = join(root, 'neighbor.ts');
    writeFileSync(path, body + padding);
    writeFileSync(neighbor, 'export function untouched() {}\n');
    const mtime = new Date('2020-01-01T00:00:00Z');
    utimesSync(path, mtime, mtime);
    const before = statSync(path);

    const instance = createGatekeeperServer({ rootDir: root, dbPath: ':memory:', indexTtlMs: 60_000 });
    const client = new Client({ name: 'snapshot-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await instance.server.connect(serverTransport);
      await client.connect(clientTransport);
      const call = (cursor?: string) =>
        client.callTool({ name: 'read_symbol', arguments: { file, symbol: 'target', cursor } });
      const getText = (result: Awaited<ReturnType<typeof call>>) =>
        (result.content as Array<{ text: string }>)[0].text;

      const first = await call();
      expect(first.isError).toBeFalsy();
      expect(getText(first)).toContain('L1: export function target() {');
      const cursor = getText(first).match(/cursor="([^"]+)"\)$/)?.[1];
      expect(cursor).toBeTruthy();

      writeFileSync(path, padding + body + (preserveMtime ? '' : padding));
      writeFileSync(neighbor, 'export function changedNeighbor() {}\n');
      if (preserveMtime) {
        utimesSync(path, mtime, mtime);
        expect(statSync(path)).toMatchObject({ mtimeMs: before.mtimeMs, size: before.size });
      }

      expect(() => readSymbol(instance.symbolStore, { rootDir: root, file, symbol: 'target' }))
        .toThrow(/Stale AST index.*Retry read_symbol/);
      const stale = await call(cursor);
      expect(stale.isError).toBe(true);
      expect(getText(stale)).toContain('Stale read_symbol cursor');

      const refreshed = await call();
      expect(refreshed.isError).toBeFalsy();
      expect(getText(refreshed)).toContain('L2: export function target() {');
      expect(getText(refreshed)).not.toContain('L1: // padding');
      expect(instance.symbolStore.findSymbolInFile('neighbor.ts', 'untouched')).toBeDefined();
      expect(instance.symbolStore.findSymbolInFile('neighbor.ts', 'changedNeighbor')).toBeUndefined();
    } finally {
      await client.close();
      await instance.server.close();
      await instance.close();
    }
  });

  it('updates rename and deletion across file metadata, symbols, and references', async () => {
    const { store } = openStore();
    const original = join(root, 'before.ts');
    const renamed = join(root, 'after.ts');
    writeFileSync(original, 'export function target() { helper(); }\n');
    await indexWorkspace(store, root);

    renameSync(original, renamed);
    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 1, pruned: 1 });
    expect(store.listFilePaths()).toEqual(['after.ts']);
    expect(store.searchSymbols('target').map((hit) => hit.rel_path)).toEqual(['after.ts']);
    expect(store.findReferences('helper').map((hit) => hit.rel_path)).toEqual(['after.ts']);

    rmSync(renamed);
    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 0, pruned: 1 });
    expect(store.listFilePaths()).toEqual([]);
    expect(store.searchSymbols('target')).toEqual([]);
    expect(store.findReferences('helper')).toEqual([]);
  });

  it('rolls back earlier writes when pruning fails during commit', async () => {
    const { db, store } = openStore();
    const changed = join(root, 'changed.ts');
    const removed = join(root, 'removed.ts');
    writeFileSync(changed, 'export function previous() { oldHelper(); }\n');
    writeFileSync(removed, 'export function gone() {}\n');
    await indexWorkspace(store, root);
    const original = store.getFileMeta('changed.ts');
    const generation = store.getGeneration();

    writeFileSync(changed, 'export function next() { newHelper(); }\n');
    rmSync(removed);
    db.exec(`
      CREATE TRIGGER reject_prune BEFORE DELETE ON files
      WHEN OLD.rel_path = 'removed.ts'
      BEGIN SELECT RAISE(ABORT, 'injected refresh failure'); END;
    `);
    await expect(indexWorkspace(store, root)).rejects.toThrow('injected refresh failure');
    expect(store.getGeneration()).toBe(generation);
    expect(store.getFileMeta('changed.ts')).toEqual(original);
    expect(store.listFilePaths()).toEqual(['changed.ts', 'removed.ts']);
    expect(store.searchSymbols('previous')).toHaveLength(1);
    expect(store.searchSymbols('next')).toEqual([]);
    expect(store.findReferences('oldHelper')).toHaveLength(1);
    expect(store.findReferences('newHelper')).toEqual([]);

    db.exec('DROP TRIGGER reject_prune');
    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 1, pruned: 1 });
    expect(store.searchSymbols('next')).toHaveLength(1);
  });

  it('reparses zero files when bytes are unchanged, including mtime-only changes', async () => {
    const { store } = openStore();
    const path = join(root, 'source.ts');
    writeFileSync(path, 'export function target() {}\n');
    await indexWorkspace(store, root);
    const original = store.getFileSymbols('source.ts');
    const getParser = vi.spyOn(parser, 'getParserForLang');

    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 0, skipped: 1 });
    const mtime = new Date('2020-01-01T00:00:00Z');
    utimesSync(path, mtime, mtime);
    expect(await indexWorkspace(store, root)).toMatchObject({ indexed: 0, skipped: 1 });
    expect(getParser).not.toHaveBeenCalled();
    expect(store.getFileMeta('source.ts')?.mtime_ms).toBe(mtime.getTime());
    expect(store.getFileSymbols('source.ts')).toEqual(original);
  });

  it('reads within a caller-owned SQLite transaction', async () => {
    const { db, store } = openStore();
    writeFileSync(join(root, 'source.ts'), 'export function target() {}\n');
    await indexWorkspace(store, root);

    db.exec('BEGIN');
    try {
      expect(readSymbol(store, { rootDir: root, file: 'source.ts', symbol: 'target' }).content)
        .toBe('L1: export function target() {}');
    } finally {
      db.exec('ROLLBACK');
    }
  });

  it('rejects an obsolete commit across connections to the same database', async () => {
    const dbPath = join(root, 'index.db');
    const { store: first } = openStore(dbPath);
    const { store: second } = openStore(dbPath);
    const path = join(root, 'source.ts');
    writeFileSync(path, 'export function initial() {}\n');
    await indexWorkspace(first, root);

    let release!: () => void;
    const gate = new Promise<void>((done) => { release = done; });
    const getParser = parser.getParserForLang;
    vi.spyOn(parser, 'getParserForLang').mockImplementationOnce(async (lang) => {
      await gate;
      return getParser(lang);
    });

    writeFileSync(path, 'export function obsolete() {}\n');
    const obsolete = indexWorkspace(first, root);
    try {
      expect(second.searchSymbols('initial')).toHaveLength(1);
      writeFileSync(path, 'export function latest() {}\n');
      await indexWorkspace(second, root);
    } finally {
      release();
      await expect(obsolete).rejects.toThrow('AST snapshot changed during refresh');
    }
    expect(first.searchSymbols('latest')).toHaveLength(1);
    expect(first.searchSymbols('obsolete')).toEqual([]);
  });
});

describe('SQLite call graph impact', () => {
  let root: string;
  let db: ReturnType<typeof openDatabase>;
  let store: SymbolStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cgk-impact-'));
    db = openDatabase(':memory:');
    store = new SymbolStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function write(path: string, source: string): void {
    writeFileSync(join(root, path), source);
  }

  it('records only bound calls, using source spans for same-line declarations', async () => {
    write('target.ts', 'export function x() {}');
    write('caller.ts', [
      'import { x as alias } from "./target.js";',
      'export const noop = () => {}, invoke = () => alias();',
      'export function annotation() { const unused: typeof alias = alias; }',
      'export function shadow(alias: () => void) { alias(); }',
    ].join('\n'));
    await indexWorkspace(store, root);

    expect(db.prepare(`
      SELECT caller.name AS caller, callee.name AS callee
      FROM symbol_calls c JOIN symbols caller ON caller.id = c.caller_symbol_id
      JOIN symbols callee ON callee.id = c.callee_symbol_id
    `).all()).toEqual([{ caller: 'invoke', callee: 'x' }]);
  });

  it('returns shortest distances, excludes cycles and scopes tests to two hops', async () => {
    write('source.ts', [
      'export function seed() { seed(); direct(); }',
      'export function direct() { seed(); direct(); }',
      'export function second() { direct(); }',
      'export function alsoDirect() { seed(); direct(); }',
      'export function third() { second(); }',
    ].join('\n'));
    write('feature.test.ts', 'import { direct } from "./source"; test("feature", () => { direct(); direct(); });');
    write('named.spec.ts', 'import { seed } from "./source"; export const exercise = () => seed();');
    write('too-far.test.ts', 'import { second } from "./source"; test("third hop", () => second());');
    write('unrelated.test.ts', 'const seed = () => {}; test("unrelated", () => seed());');
    await indexWorkspace(store, root);

    expect(store.getImpact('./source.ts', 'seed')).toEqual({
      callers: [
        { rel_path: 'named.spec.ts', qualified_name: 'exercise', start_line: 1, depth: 1 },
        { rel_path: 'source.ts', qualified_name: 'direct', start_line: 2, depth: 1 },
        { rel_path: 'source.ts', qualified_name: 'alsoDirect', start_line: 4, depth: 1 },
        { rel_path: 'source.ts', qualified_name: 'second', start_line: 3, depth: 2 },
      ],
      tests: ['feature.test.ts', 'named.spec.ts'],
    });
    expect(store.getImpact('source.ts', 'missing')).toBeUndefined();
  });

  it('links direct static calls to their declaring class across local and imported bindings', async () => {
    write('service.ts', [
      'export class Service { static update() {} reset() {} }',
      'export class Other { update() {} }',
      'export function local() { Service.update(); Service.reset(); }',
    ].join('\n'));
    write('caller.ts', [
      'import { Service as API, Other } from "./service.js";',
      'import * as services from "./service.js";',
      'export function imported() { API.update(); }',
      'export function namespace() { services.Service.update(); }',
      'export function shadow(API: { update(): void }) { API.update(); }',
      'export function instance() { Other.update(); }',
    ].join('\n'));
    await indexWorkspace(store, root);

    expect(db.prepare(`
      SELECT caller.name AS caller, callee.qualified_name AS callee
      FROM symbol_calls c JOIN symbols caller ON caller.id = c.caller_symbol_id
      JOIN symbols callee ON callee.id = c.callee_symbol_id ORDER BY caller.name
    `).all()).toEqual([
      { caller: 'imported', callee: 'Service.update' },
      { caller: 'local', callee: 'Service.update' },
      { caller: 'namespace', callee: 'Service.update' },
    ]);
    expect(store.getImpact('service.ts', 'Service.update')?.callers.map((caller) => caller.qualified_name))
      .toEqual(['imported', 'namespace', 'local']);
  });

  it('refreshes legacy snapshots and removes and restores cross-file edges as targets change', async () => {
    const dbPath = join(root, 'index.db');
    db.close();
    db = openDatabase(dbPath);
    store = new SymbolStore(db);
    write('target.js', 'export default function () {}');
    write('target.jsx', 'export function leaf() {}');
    write('caller.js', [
      'import leaf from "./target.js"; export const wrapper = () => leaf();',
      'export function shadow(leaf) { leaf(); }',
      'export const shadowArrow = (leaf) => leaf();',
    ].join('\n'));
    const expected = {
      callers: [{ rel_path: 'caller.js', qualified_name: 'wrapper', start_line: 1, depth: 1 }],
      tests: [],
    };
    await indexWorkspace(store, root);
    expect(store.getImpact('target.js', 'default')).toEqual(expected);

    db.exec(`
      UPDATE files SET ast_version = 4;
      DROP TABLE symbol_calls;
      DROP INDEX idx_symbol_refs_call;
      ALTER TABLE symbol_refs DROP COLUMN call_offset;
    `);
    db.close();
    db = openDatabase(dbPath);
    store = new SymbolStore(db);
    expect((await indexWorkspace(store, root)).indexed).toBe(3);
    expect(store.getImpact('target.js', 'default')).toEqual(expected);

    rmSync(join(root, 'target.js'));
    await indexWorkspace(store, root);
    expect(db.prepare('SELECT * FROM symbol_calls').all()).toEqual([]);
    write('target.js', 'export default function () { return 1; }');
    expect((await indexWorkspace(store, root)).indexed).toBe(1);
    expect(store.getImpact('target.js', 'default')).toEqual(expected);
  });

  it('maps Python test functions through resolved imports', async () => {
    write('jobs.py', 'def run(): pass');
    write('test_jobs.py', 'from jobs import run as start\ndef test_run(): start()');
    await indexWorkspace(store, root);
    expect(store.getImpact('jobs.py', 'run')).toEqual({
      callers: [{ rel_path: 'test_jobs.py', qualified_name: 'test_run', start_line: 2, depth: 1 }],
      tests: ['test_jobs.py'],
    });
  });
});

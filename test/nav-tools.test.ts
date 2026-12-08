import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { runBudgetedNavBenchmark } from '../benchmarks/nav-bench.js';
import { indexWorkspace } from '../src/ast/indexer.js';
import { createGatekeeperServer } from '../src/server.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { findReferences } from '../src/tools/find-references.js';
import { readSymbol, readSymbols } from '../src/tools/read-symbol.js';
import { repoMap } from '../src/tools/repo-map.js';
import { symbolOutline } from '../src/tools/symbol-outline.js';

describe('Navigation tools (repoMap, symbolOutline, readSymbol, findReferences)', () => {
  const tempDirs: string[] = [];
  const dbs: Array<ReturnType<typeof openDatabase>> = [];

  afterEach(() => {
    while (dbs.length > 0) dbs.pop()?.close();
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('scopes FTS and LIKE before ranking and limiting, with literal path boundaries', () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    for (const relPath of [
      'a/outside.ts', 'b/outside.ts', 'zXY/sub.ts', 'z_%2/sub.ts', 'z_%/sub.ts',
    ]) {
      store.upsertFileIndex({
        relPath, lang: 'typescript', sha256: 'test', mtimeMs: 0, lineCount: 1, refs: [],
        symbols: [{
          name: 'pick', qualifiedName: 'pick', kind: 'function', isExported: true,
          signature: 'export function pick()', docstring: 'scope distinct needle',
          startLine: 1, endLine: 1,
        }],
      });
    }

    // Both FTS terms occur, but the contiguous LIKE phrase does not.
    expect(store.searchSymbols('scope needle', 2).map((hit) => hit.rel_path))
      .toEqual(['a/outside.ts', 'b/outside.ts']);
    expect(repoMap(store, { query: 'scope needle', limit: 1, path: './z_%\\' }).content)
      .toMatch(/^z_%\/sub\.ts:L1/);

    db.exec('DROP TABLE symbols_fts');
    expect(store.searchSymbols('distinct needle', 2).map((hit) => hit.rel_path))
      .toEqual(['a/outside.ts', 'b/outside.ts']);
    expect(repoMap(store, { query: 'distinct needle', limit: 1, path: 'z_%' }).content)
      .toMatch(/^z_%\/sub\.ts:L1/);
    expect(repoMap(store, { query: 'distinct needle', limit: 1, path: 'z_%/sub.ts' }).files_count)
      .toBe(1);
    expect(repoMap(store, { query: 'distinct needle', limit: 1, path: 'Z_%' }).files_count)
      .toBe(0);
  });

  it('caps structural and search maps and includes omitted rows in the counts', () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    for (let i = 0; i < 50; i += 1) {
      const name = `longName${i}_${'x'.repeat(450)}`;
      store.upsertFileIndex({
        relPath: `src/file${i}.ts`, lang: 'typescript', sha256: 'test', mtimeMs: 0,
        lineCount: 1, refs: [],
        symbols: [{
          name, qualifiedName: name, kind: 'function', signature: `export function ${name}()`,
          isExported: true, startLine: 1, endLine: 1,
        }],
      });
    }
    for (const query of [undefined, 'function']) {
      const input = { limit: 50, query };
      const map = repoMap(store, input);
      expect(map.content.length).toBeLessThanOrEqual(12_000);
      expect(map.content.split('\n')).toHaveLength(map.files_count + 1);
      expect(map.content).toContain(`+${map.omitted_count} more ${query ? 'hits' : 'files'}`);
      expect(map.omitted_count).toBeGreaterThan(0);
      expect(map.files_count + map.omitted_count).toBe(50);
      expect(repoMap(store, input)).toEqual(map);
    }
  });

  it('continues exact source lines through the MCP server and rejects a same-size edit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-read-pages-'));
    tempDirs.push(dir);
    const file = 'source.ts';
    const lines = [
      'export function first() {',
      ...Array.from({ length: 265 }, (_, i) => `  const record${i} = "${'x'.repeat(90)}";`),
      '}',
      'export function second() { return 7; }',
    ];
    writeFileSync(join(dir, file), lines.join('\r\n'));
    const instance = createGatekeeperServer({ rootDir: dir, dbPath: ':memory:' });
    const client = new Client({ name: 'nav-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await instance.server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const input = { file, symbols: ['first', 'second'], include_deps: true };
      const call = (cursor?: string) =>
        client.callTool({ name: 'read_symbol', arguments: { ...input, cursor } });
      const allLines: string[] = [];
      let cursor: string | undefined;
      let firstCursor: string | undefined;
      let pages = 0;
      do {
        const result = await call(cursor);
        expect(result.isError).toBeFalsy();
        const text = (result.content as Array<{ text: string }>)[0].text;
        expect(text.length).toBeLessThanOrEqual(12_000);
        allLines.push(...(text.match(/^L\d+: .*$/gm) ?? []));
        cursor = text.match(/cursor="([^"]+)"\)$/)?.[1];
        firstCursor ??= cursor;
        pages += 1;
      } while (cursor && pages < 10);
      expect(pages).toBeGreaterThan(1);
      expect(cursor).toBeUndefined();
      expect(allLines).toEqual(lines.map((line, i) => `L${i + 1}: ${line}`));

      expect((await call('broken')).isError).toBe(true);
      writeFileSync(join(dir, file), lines.join('\r\n').replace('return 7', 'return 8'));
      const stale = await call(firstCursor);
      expect(stale.isError).toBe(true);
      expect((stale.content as Array<{ text: string }>)[0].text)
        .toContain('Stale read_symbol cursor');
    } finally {
      await client.close();
      await instance.server.close();
      await instance.close();
    }
  });

  it('preserves oversized source lines across pages without cutting surrogate pairs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-read-long-line-'));
    tempDirs.push(dir);
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    const file = 'long.ts';
    const line = `export function long() { return "${'\u{1F642}'.repeat(12_000)}"; }`;
    writeFileSync(join(dir, file), line);
    await indexWorkspace(store, dir);
    let cursor: string | undefined;
    const parts: string[] = [];
    do {
      const page = readSymbol(store, { rootDir: dir, file, symbol: 'long', cursor });
      expect(page.content.length).toBeLessThanOrEqual(12_000);
      expect(page.content).not.toMatch(/[\uD800-\uDBFF]$/);
      parts.push(page.content);
      cursor = page.continuation;
    } while (cursor && parts.length < 10);
    expect(cursor).toBeUndefined();
    expect(parts.join('')).toBe(`L1: ${line}`);
  });

  it('reduces budgeted navigation tokens by at least 30% with all evidence recovered', async () => {
    const result = await runBudgetedNavBenchmark();
    expect(result.reductionPct).toBeGreaterThanOrEqual(30);
    expect(result.passed).toBe(true);
  }, 15_000);

  it('limits outlines in source order and filters names and signatures before limiting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-outline-'));
    tempDirs.push(dir);
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    const file = 'many.ts';
    const declarations = Array.from({ length: 85 }, (_, index) =>
      `export function item${85 - index}(value: ${index > 79 ? 'string' : 'number'}) {}`,
    );
    writeFileSync(join(dir, file), declarations.join('\n'));
    await indexWorkspace(store, dir);

    const outline = symbolOutline(store, { file });
    expect(outline.symbol_count).toBe(85);
    expect(outline.content.split('\n').slice(1, 3)).toEqual([
      expect.stringContaining('L1-L1 [exported function] item85'),
      expect.stringContaining('L2-L2 [exported function] item84'),
    ]);
    expect(outline.content).toContain('5 symbols omitted');
    expect(outline.content).not.toContain('L81-L81');
    const filtered = symbolOutline(store, { file, limit: 1, query: ' STRING ' });
    expect(filtered.symbol_count).toBe(5);
    expect(filtered.content).toContain('L81-L81 [exported function] item5');
    expect(filtered.content).toContain('4 symbols omitted');
    expect(symbolOutline(store, { file, query: 'ITEM85' }).symbol_count).toBe(1);
    expect(symbolOutline(store, { file, query: 'no-such-symbol' }).content).toContain('no matching symbols');
    expect(symbolOutline(store, { file, limit: 85 }).content).toContain('L85-L85');
  });

  it('uses staged and untracked files before recent Git history and searches leading docs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-ranking-'));
    tempDirs.push(dir);
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    const workspace = join(dir, 'workspace');
    mkdirSync(workspace);
    writeFileSync(join(workspace, 'a-stable.ts'), 'export function stable() {}\n');
    writeFileSync(join(workspace, 'call.ts'), 'import { stable } from "./a-stable";\nstable();\n');
    writeFileSync(join(workspace, 'z-récént.ts'), [
      '/** A hydrological overview. */', 'export function recent() {}',
      '// This detached comment mentions sedimentation.', '', 'export const other = () => {};', '',
      '/** Studies hydrology. */', 'export function climate() {}',
      'export function hydrology() {}',
    ].join('\n'));
    await indexWorkspace(store, workspace);

    const input = { rootDir: workspace, limit: 1 };
    expect(repoMap(store, input).content).toMatch(/^a-stable\.ts/);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git('init', '--quiet');
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'workspace/a-stable.ts\nworkspace/call.ts\n');
    git('add', '--', 'workspace/z-récént.ts');
    git('-c', 'user.name=CGK Test', '-c', 'user.email=cgk@example.com', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.git/no-hooks', 'commit', '--quiet', '-m', 'Recent change');

    expect(repoMap(store, input)).toMatchObject({ files_count: 1, omitted_count: 2 });
    expect(repoMap(store, input).content).toMatch(/^z-récént\.ts/);
    expect(repoMap(store, { rootDir: workspace, limit: 3 }).content).toMatch(/^z-récént\.ts/);
    expect(repoMap(store, { ...input, focus_files: [] }).content).toMatch(/^a-stable\.ts/);
    expect(repoMap(store, { ...input, focus_files: ['missing.ts'] }).content).toMatch(/^a-stable\.ts/);
    expect(repoMap(store, { ...input, query: 'hydrological' }).content).toContain('z-récént.ts:L2');
    const mixedHits = repoMap(store, { ...input, limit: 10, query: 'hydrology' });
    expect(mixedHits.content).toContain('[function] climate');
    expect(mixedHits.content).toContain('[function] hydrology');
    expect(repoMap(store, { ...input, query: 'sedimentation' }).files_count).toBe(0);

    writeFileSync(join(workspace, 'extra.ts'), 'stable();\nstable();\n');
    await indexWorkspace(store, workspace);
    expect(repoMap(store, input).content).toMatch(/^extra\.ts/);
    git('add', '--', 'workspace/extra.ts');
    expect(repoMap(store, input).content).toMatch(/^extra\.ts/);
    expect(repoMap(store, { ...input, focus_files: ['./a-stable.ts'] }).content).toMatch(/^a-stable\.ts/);
    writeFileSync(join(workspace, 'z-récént.ts'), 'export function recent() {}\n');
    await indexWorkspace(store, workspace);
    expect(repoMap(store, { ...input, limit: 2 }).content.split('\n').slice(0, 2))
      .toEqual([expect.stringMatching(/^extra\.ts/), expect.stringMatching(/^z-récént\.ts/)]);
  });

  it('ranks transitive imports and resolved symbols from focus files outside the output scope', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cgk-pagerank-'));
    tempDirs.push(root);
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    mkdirSync(join(root, 'lib'));
    writeFileSync(join(root, 'lib', 'a-other.ts'), 'export function run() {}\n');
    writeFileSync(join(root, 'lib', 'z-target.ts'), 'export function other() {}\nexport function run() {}\n');
    writeFileSync(join(root, 'b-bridge.ts'), 'import { run as work } from "./lib/z-target.js";\nwork();\n');
    writeFileSync(join(root, 'side-effects.js'), 'import "./b-bridge.js";\n');
    writeFileSync(join(root, 'side-effects.d.ts'), 'export {};\n');
    writeFileSync(join(root, 'z-entry.js'), 'import "./side-effects.js";\n');
    await indexWorkspace(store, root);

    const input = { path: 'lib', limit: 1, maxSymbolsPerFile: 1, focus_files: ['.\\z-entry.js'] };
    const ranked = repoMap(store, input);
    expect(ranked).toMatchObject({ files_count: 1, omitted_count: 1 });
    expect(ranked.content).toMatch(/^lib\/z-target\.ts \(3L\): function run, \+1 more/);
    expect(repoMap(store, { ...input, focus_files: ['lib/a-other.ts'] }).content).toMatch(/^lib\/a-other\.ts/);
    expect(repoMap(store, { ...input, focus_files: ['missing.ts', 'z-entry.js', './z-entry.js'] })).toEqual(ranked);

    const rebuilt = openDatabase(':memory:');
    dbs.push(rebuilt);
    const reordered = new SymbolStore(rebuilt);
    for (const relPath of store.listFilePaths().reverse()) {
      reordered.upsertFileIndex({
        relPath, lang: 'typescript', sha256: 'placeholder', mtimeMs: 0, lineCount: 0, symbols: [], refs: [],
      });
    }
    await indexWorkspace(reordered, root);
    rebuilt.exec('UPDATE files SET indexed_at = indexed_at + 1000');
    expect(repoMap(reordered, input)).toEqual(ranked);
  });

  it('builds JavaScript ranking edges from binding targets and reads aliased dependencies', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cgk-bound-graph-'));
    tempDirs.push(root);
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    writeFileSync(join(root, 'a.js'), 'export function shared() {}\nexport function work() {}\n');
    writeFileSync(join(root, 'b.js'), 'export function shared() {}\nexport function work() {}\n');
    writeFileSync(join(root, 'call.js'), [
      'import { shared, work as run } from "./b.js";',
      'export function invoke() { shared(); run(); }',
    ].join('\n'));
    await indexWorkspace(store, root);

    const graph = store.getRepoMapGraph();
    const caller = graph.files.find((file) => file.rel_path === 'call.js')!;
    const target = graph.files.find((file) => file.rel_path === 'b.js')!;
    expect(graph.references.filter((ref) => ref.file_id === caller.id).map((ref) => ref.symbol_id).sort())
      .toEqual(graph.symbols.filter((symbol) => symbol.file_id === target.id).map((symbol) => symbol.id).sort());
    const result = readSymbols(store, { rootDir: root, file: 'call.js', symbols: ['invoke'], includeDeps: true });
    expect(result.dependencies.map((dep) => [dep.rel_path, dep.qualified_name])).toEqual([
      ['b.js', 'shared'], ['b.js', 'work'],
    ]);
  });

  it('supports repoMap, symbolOutline, readSymbol, and findReferences across TS and C#', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-nav-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src', 'nested'), { recursive: true });

    writeFileSync(
      join(dir, 'src', 'token.ts'),
      [
        'export interface TokenStats {',
        '  raw: number;',
        '}',
        '',
        'export class TokenCounter {',
        '  count(text: string): number {',
        '    return text.length;',
        '  }',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'src', 'nested', 'caller.ts'),
      [
        'import { TokenCounter } from "../token.js";',
        'export function runCount(input: string): number {',
        '  const counter = new TokenCounter();',
        '  return counter.count(input);',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'src', 'Gatekeeper.cs'),
      [
        'namespace Gatekeeper;',
        'public class IndexService {',
        '  public int ComputeHash(string body) {',
        '    return body.Length;',
        '  }',
        '}',
      ].join('\n'),
    );

    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new SymbolStore(db);
    await indexWorkspace(store, dir);

    const rootMap = repoMap(store, { path: '.' });
    expect(rootMap.files_count).toBe(3);

    const topMap = repoMap(store, { path: 'src', depth: 0 });
    expect(topMap.files_count).toBe(2);
    expect(topMap.content).toContain('src/token.ts');
    expect(topMap.content).toContain('src/Gatekeeper.cs');
    expect(topMap.content).not.toContain('src/nested/caller.ts');

    const outline = symbolOutline(store, { file: 'src/token.ts' });
    expect(outline.symbol_count).toBe(3);
    expect(outline.content).toContain('L5-L9 [exported class] TokenCounter');
    expect(outline.content).toContain('L6-L8 [method] TokenCounter.count');
    expect(outline.content).not.toContain('return text.length;');

    const methodBody = readSymbol(store, {
      rootDir: dir,
      file: 'src/token.ts',
      symbol: 'TokenCounter.count',
    });
    expect(methodBody.start_line).toBe(6);
    expect(methodBody.end_line).toBe(8);
    expect(methodBody.content).toContain('return text.length;');

    const byName = readSymbol(store, {
      rootDir: dir,
      file: 'src/token.ts',
      symbol: 'count',
    });
    expect(byName.symbol).toBe('TokenCounter.count');
    expect(byName.content).toContain('return text.length;');

    const csMethod = readSymbol(store, {
      rootDir: dir,
      file: 'src/Gatekeeper.cs',
      symbol: 'IndexService.ComputeHash',
    });
    expect(csMethod.content).toContain('return body.Length;');

    const refs = findReferences(store, { symbol: 'TokenCounter' });
    expect(refs.count).toBeGreaterThanOrEqual(1);
    expect(refs.content).toContain('src/nested/caller.ts:L3');

    const batched = readSymbols(store, {
      rootDir: dir,
      file: 'src/token.ts',
      symbols: ['TokenStats', 'TokenCounter.count'],
    });
    expect(batched.items).toHaveLength(2);
    expect(batched.content).toContain('interface TokenStats');
    expect(batched.content).toContain('return text.length;');

    const ranked = repoMap(store, { limit: 1 });
    expect(ranked.files_count).toBe(1);
    expect(ranked.omitted_count).toBe(2);
    expect(ranked.content).toContain('src/token.ts');
    expect(ranked.content).toContain('+2 more files');

    const ftsHits = repoMap(store, { query: 'ComputeHash' });
    expect(ftsHits.content).toContain('src/Gatekeeper.cs:L3');
    expect(ftsHits.content).toContain('IndexService.ComputeHash');

    const withDeps = readSymbols(store, {
      rootDir: dir,
      file: 'src/nested/caller.ts',
      symbols: ['runCount'],
      includeDeps: true,
    });
    expect(withDeps.content).toContain('## Dependencies (1-hop)');
    expect(withDeps.content).toContain('src/token.ts:L5');
    expect(withDeps.content).toContain('export class TokenCounter');
  });
});

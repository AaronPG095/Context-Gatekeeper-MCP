import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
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

  it('boosts recently changed files only when truncating and searches leading docs', async () => {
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
    git('add', '--', 'workspace/z-récént.ts');
    git('-c', 'user.name=CGK Test', '-c', 'user.email=cgk@example.com', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.git/no-hooks', 'commit', '--quiet', '-m', 'Recent change');

    expect(repoMap(store, input)).toMatchObject({ files_count: 1, omitted_count: 2 });
    expect(repoMap(store, input).content).toMatch(/^z-récént\.ts/);
    expect(repoMap(store, { rootDir: workspace, limit: 3 }).content).toMatch(/^a-stable\.ts/);
    expect(repoMap(store, { ...input, query: 'hydrological' }).content).toContain('z-récént.ts:L2');
    const mixedHits = repoMap(store, { ...input, limit: 10, query: 'hydrology' });
    expect(mixedHits.content).toContain('[function] climate');
    expect(mixedHits.content).toContain('[function] hydrology');
    expect(repoMap(store, { ...input, query: 'sedimentation' }).files_count).toBe(0);

    writeFileSync(join(workspace, 'extra.ts'), 'stable();\nstable();\n');
    await indexWorkspace(store, workspace);
    expect(repoMap(store, input).content).toMatch(/^a-stable\.ts/);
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

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { getDefaultDbPath, openDatabase } from '../src/store/db.js';
import { loadWorkspace } from '../src/store/federation.js';
import { SymbolStore } from '../src/store/symbols.js';

let dir: string, root: string, config: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'contextplane-fed-'));
  vi.stubEnv('CONTEXTPLANE_CACHE_DIR', join(dir, 'cache'));
  root = join(dir, 'lib');
  mkdirSync(join(root, '.contextplane'), { recursive: true });
  config = join(root, '.contextplane', 'workspace.json');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function index(name: string, files: Record<string, string>) {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(path, file), text);
  const db = openDatabase(getDefaultDbPath(path));
  try {
    await indexWorkspace(new SymbolStore(db), path);
  } finally { db.close(); }
}

it('loads optional sibling roots and validates repo entries', () => {
  expect(loadWorkspace(root)).toEqual([]);
  writeFileSync(config, JSON.stringify({ repos: ['../app'] }));
  expect(loadWorkspace(root)).toContainEqual({ root: join(dir, 'app') });
  for (const repos of [null, [{}], ['../../outside'], ['../app', '../app'], [{ root: '.', package: 3 }]]) {
    writeFileSync(config, JSON.stringify({ repos }));
    expect(() => loadWorkspace(root)).toThrow(/workspace.json/);
  }
});

it('traces aliases and re-exports across two package boundaries and stops before hop three', async () => {
  writeFileSync(config, JSON.stringify({ repos: ['../api', { root: '../app' }, '../checks', '../missing', '../empty'] }));
  await index('lib', {
    'package.json': '{"name":"@demo/lib"}',
    'index.ts': "export { seed as run } from './core';",
    'core.ts': 'export function seed() {}',
  });
  await index('api', {
    'package.json': '{"name":"api"}',
    'index.ts': "import { run as invoke } from '@demo/lib'; export function wrap() { invoke(); invoke(); }",
    'other.ts': "import { run } from 'unrelated'; function wrong() { run(); }",
  });
  await index('app', {
    'app.ts': "import { wrap } from 'api'; export function use() { wrap(); } function third() { use(); }",
    'app.test.ts': "import { wrap } from 'api'; wrap();",
  });
  await index('empty', {});
  await index('checks', { 'only.test.ts': "import { run } from '@demo/lib'; run();" });
  const expected = {
    callers: [
      { rel_path: '../api/index.ts', qualified_name: 'wrap', start_line: 1, depth: 1 },
      { rel_path: '../app/app.ts', qualified_name: 'use', start_line: 1, depth: 2 },
    ],
    tests: ['../app/app.test.ts', '../checks/only.test.ts'],
  };
  const db = openDatabase(getDefaultDbPath(root));
  try {
    const store = new SymbolStore(db);
    expect(store.getImpact('core.ts', 'seed', root)).toEqual(expected);
    expect(store.getImpact('core.ts', 'seed')).toEqual({ callers: [], tests: [] });
  } finally { db.close(); }
  const output = execFileSync(process.execPath, ['dist/src/cli.js', '--root', root, 'impact', 'core.ts', 'seed'], { encoding: 'utf8' });
  expect(JSON.parse(output)).toEqual(expected);
  expect(existsSync(getDefaultDbPath(join(dir, 'missing')))).toBe(false);
}, 20000);

it('combines local and external edges, ignores broken indexes and keeps the nearest caller', async () => {
  writeFileSync(config, JSON.stringify({ repos: [
    { root: '.', package: 'lib', entry: 'core.ts' }, '../api', '../broken',
  ] }));
  await index('lib', {
    'core.ts': 'export function seed() {} export function local() { seed(); }',
  });
  await index('api', {
    'client.js': [
      "import { seed, local } from 'lib';",
      'function direct() { seed(); local(); }',
      'function viaLocal() { local(); }',
      'function viaDirect() { direct(); }',
    ].join('\n'),
  });
  writeFileSync(getDefaultDbPath(join(dir, 'broken')), 'not an index');
  const db = openDatabase(getDefaultDbPath(root));
  try {
    const impact = new SymbolStore(db).getImpact('core.ts', 'seed', root);
    expect(impact?.callers.map(c => [c.qualified_name, c.depth])).toEqual([
      ['direct', 1], ['local', 1], ['viaLocal', 2], ['viaDirect', 2],
    ]);
  } finally { db.close(); }
});

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { readScipIndex } from '../src/ast/scip-import.js';
import { decodeScip } from '../src/ast/scip-protobuf.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';

const cli = fileURLToPath(new URL('../dist/src/cli.js', import.meta.url));
const target = 'scip-typescript npm example 1.0 api.ts/perform().';
const caller = 'scip-typescript npm example 1.0 main.ts/runJob().';
const abstract = 'scip-typescript npm example 1.0 api.ts/Contract#perform().';
const alias = 'local 0';

function message(...fields: Buffer[]): Buffer {
  return Buffer.concat(fields);
}

function varint(value: number): Buffer {
  const bytes: number[] = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  return Buffer.from([...bytes, value]);
}

function numberField(field: number, value: number): Buffer {
  return message(varint(field * 8), varint(value));
}

function bytesField(field: number, value: Buffer | string): Buffer {
  const bytes = typeof value === 'string' ? Buffer.from(value) : value;
  return message(varint(field * 8 + 2), varint(bytes.length), bytes);
}

describe('compiler enrichment', () => {
  let root: string;
  let dbPath: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'contextplane-compiler-'));
    dbPath = join(root, 'index.db');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function runCli(...args: string[]) {
    return JSON.parse(execFileSync(process.execPath, ['--no-warnings', cli, '--root', root, '--db', dbPath, ...args],
      { encoding: 'utf8', timeout: 15_000 }));
  }

  it('decodes SCIP protobuf typed ranges and legacy packed ranges', async () => {
    const protobuf = bytesField(2, message(
      bytesField(1, 'sample.unknown'), numberField(6, 1),
      bytesField(2, message(bytesField(2, target), numberField(3, 1),
        bytesField(1, Buffer.from([0, 0, 1])),
        bytesField(8, message(numberField(2, 4), numberField(3, 11))))),
      bytesField(3, message(bytesField(1, target), numberField(5, 17), bytesField(6, 'perform'),
        bytesField(7, bytesField(5, 'function perform()')))),
    ));
    expect(decodeScip(protobuf)[0].occurrences?.[0].range).toEqual([0, 4, 11]);
    expect(() => decodeScip(protobuf.subarray(0, -1))).toThrow('Invalid SCIP protobuf');
    const index = join(root, 'index.scip');
    writeFileSync(index, protobuf);
    writeFileSync(join(root, 'sample.unknown'), '🚀perform');
    const db = openDatabase(dbPath);
    try {
      const store = new SymbolStore(db);
      await indexWorkspace(store, root, undefined, readScipIndex(root, index));
      expect(store.findSymbolInFile('sample.unknown', 'perform')).toMatchObject({
        kind: 'function', signature: 'function perform()', ts_start_offset: 2,
      });
      await indexWorkspace(store, root);
      expect(store.getFileSymbols('sample.unknown')).toHaveLength(1);
      writeFileSync(join(root, 'sample.unknown'), 'modified');
      await indexWorkspace(store, root);
      expect(store.getFileSymbols('sample.unknown')).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('imports definitions, alias references, compiler relationships and call edges through the CLI', () => {
    writeFileSync(join(root, 'api.ts'), 'export function perform() {}\ninterface Contract { perform(): void }\n');
    writeFileSync(join(root, 'main.ts'), 'function runJob(receiver: any) { receiver.perform(); }\n');
    const index = join(root, 'index.json');
    writeFileSync(index, JSON.stringify({ documents: [
      { relative_path: 'main.ts', occurrences: [
        { symbol: caller, symbol_roles: 1, range: [0, 9, 15] },
        { symbol: alias, range: [0, 42, 49] },
      ], symbols: [{ symbol: alias, relationships: [{ symbol: target, is_definition: true }] }] },
      { relative_path: 'api.ts', occurrences: [
        { symbol: target, symbol_roles: 1, range: [0, 16, 23] },
        { symbol: abstract, symbol_roles: 1, range: [1, 21, 28] },
      ], symbols: [{ symbol: target, relationships: [{ symbol: abstract, is_implementation: true, is_reference: true }] }] },
    ] }));
    expect(runCli('index', '--scip', index)).toMatchObject({ indexed: 2, scipDocuments: 2 });
    expect(runCli('index', '--scip', index)).toMatchObject({ indexed: 0, scipDocuments: 2 });
    expect(runCli('impact', 'api.ts', 'perform')).toMatchObject({
      callers: [{ rel_path: 'main.ts', qualified_name: 'runJob', start_line: 1, depth: 1 }],
    });
    const db = openDatabase(dbPath);
    try {
      const store = new SymbolStore(db);
      expect(store.findReferences('perform', 10, 'api.ts')).toHaveLength(1);
      expect(store.findReferences('Contract.perform', 10, 'api.ts')).toEqual([
        { rel_path: 'main.ts', symbol_name: 'perform', line_no: 1, col_no: 43,
          snippet: 'function runJob(receiver: any) { receiver.perform(); }' },
      ]);
      expect(db.prepare('SELECT count(*) AS count FROM scip_relationships').get()).toEqual({ count: 2 });
      expect(db.prepare("SELECT count(*) AS count FROM symbol_refs WHERE ts_binding = 'scip'").get()).toEqual({ count: 1 });
    } finally {
      db.close();
    }
  });

  it('uses passive stdio definitions only for unresolved calls and ignores ambiguous results', () => {
    writeFileSync(join(root, 'api.ts'), 'export function perform() {}\nexport function backup() {}\n');
    writeFileSync(join(root, 'main.ts'), [
      "import { perform } from './api.js';",
      'function known() { perform(); }',
      'function dynamic(receiver: any) { receiver.perform(); }',
      'function uncertain(receiver: any) { receiver.backup(); }',
    ].join('\n'));
    const server = fileURLToPath(new URL('./fixtures/passive-lsp.cjs', import.meta.url));
    const log = join(root, 'lsp.log');
    expect(runCli('index')).not.toHaveProperty('lsp');
    expect(existsSync(log)).toBe(false);
    expect(runCli('index', '--lsp', '--', process.execPath, server, log)).toMatchObject({
      lsp: { queried: 2, resolved: 1 },
    });
    expect(readFileSync(log, 'utf8')).toBe('2:43\n3:45\n');
    expect(runCli('impact', 'api.ts', 'perform').callers).toEqual([
      { rel_path: 'main.ts', qualified_name: 'known', start_line: 2, depth: 1 },
      { rel_path: 'main.ts', qualified_name: 'dynamic', start_line: 3, depth: 1 },
    ]);
    expect(runCli('impact', 'api.ts', 'backup').callers).toEqual([]);
    const db = openDatabase(dbPath);
    try {
      const store = new SymbolStore(db);
      expect(store.findReferences('perform', 10, 'api.ts').map((ref) => ref.line_no)).toEqual([2, 3]);
    } finally {
      db.close();
    }
    writeFileSync(join(root, 'api.ts'), '\nexport function perform() {}\nexport function backup() {}\n');
    expect(runCli('impact', 'api.ts', 'perform').callers).toEqual([
      { rel_path: 'main.ts', qualified_name: 'known', start_line: 2, depth: 1 },
    ]);
  });

  it('uses the SCIP target over a conflicting AST binding and restores the AST result when replaced', () => {
    writeFileSync(join(root, 'api.ts'), 'export function first() {}\nexport function second() {}\n');
    writeFileSync(join(root, 'main.ts'), "import { first } from './api.js';\nfunction caller() { first(); }\n");
    const index = join(root, 'index.json');
    const importTarget = (name: string, line: number) => {
      const symbol = `scip-typescript npm example 1.0 api.ts/${name}().`;
      writeFileSync(index, JSON.stringify({ documents: [
        { relativePath: 'api.ts', occurrences: [{ range: [line, 16, 16 + name.length], symbol, symbolRoles: 1 }] },
        { relativePath: 'main.ts', occurrences: [{ range: [1, 20, 25], symbol }] },
      ] }));
      runCli('index', '--scip', index);
    };
    importTarget('first', 0);
    const db = openDatabase(dbPath);
    try {
      const store = new SymbolStore(db);
      expect(store.findReferences('first')).toMatchObject([{ rel_path: 'main.ts' }]);
      importTarget('second', 1);
      expect(store.getImpact('api.ts', 'first')?.callers).toEqual([]);
      expect(store.findReferences('first', 10, 'api.ts')).toEqual([]);
      expect(store.getImpact('api.ts', 'second')?.callers).toMatchObject([{ qualified_name: 'caller' }]);
      writeFileSync(index, JSON.stringify({ documents: [] }));
      runCli('index', '--scip', index);
      expect(store.getImpact('api.ts', 'first')?.callers).toMatchObject([{ qualified_name: 'caller' }]);
      expect(store.getImpact('api.ts', 'second')?.callers).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('keeps the AST snapshot usable when the configured language server cannot start', () => {
    writeFileSync(join(root, 'main.ts'), 'function runJob(receiver: any) { receiver.perform(); }\n');
    expect(runCli('index', '--lsp', '--', join(root, 'missing-language-server'))).toMatchObject({
      indexed: 1, lsp: { queried: 0, resolved: 0, warning: expect.stringContaining('ENOENT') },
    });
  });

  it('preserves JavaScript name-based reference results in default AST mode', async () => {
    for (const name of ['first', 'second']) {
      writeFileSync(join(root, `${name}.js`), 'export function perform() {}\n');
      writeFileSync(join(root, `${name}-caller.js`),
        `import { perform } from './${name}.js';\nfunction caller() { perform(); }\n`);
    }
    const db = openDatabase(dbPath);
    try {
      const store = new SymbolStore(db);
      await indexWorkspace(store, root);
      expect(store.findReferences('perform', 10, 'first.js').map((ref) => ref.rel_path))
        .toEqual(['first-caller.js', 'second-caller.js']);
    } finally {
      db.close();
    }
  });

  it('bounds teardown when a language server ignores shutdown and SIGTERM', () => {
    writeFileSync(join(root, 'main.ts'), 'function runJob(receiver: any) { receiver.perform(); }\n');
    const server = fileURLToPath(new URL('./fixtures/passive-lsp.cjs', import.meta.url));
    const log = join(root, 'lsp.log');
    expect(runCli('index', '--lsp', '--', process.execPath, server, log, 'ignore-shutdown')).toMatchObject({
      indexed: 1, lsp: { queried: 1, resolved: 0 },
    });
  }, 16_000);
});

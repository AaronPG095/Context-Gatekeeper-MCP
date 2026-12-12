import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { editSymbol, editSymbols } from '../src/tools/edit-symbol.js';
import { readSymbol } from '../src/tools/read-symbol.js';

describe('editSymbol', () => {
  let rootDir: string;
  let db: ReturnType<typeof openDatabase>;
  let store: SymbolStore;
  const file = 'source.ts';

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'cgk-edit-'));
    db = openDatabase(':memory:');
    store = new SymbolStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('replaces only the AST span and immediately refreshes only the edited file', async () => {
    const prefix = '/* 🧪 */\r\nexport class Box { ';
    const body = 'target() {\r\n  return "é";\r\n}';
    const suffix = ' neighbor() {} }\r\n';
    const path = join(rootDir, file);
    writeFileSync(path, prefix + body + suffix);
    const neighborPath = join(rootDir, 'neighbor.ts');
    writeFileSync(neighborPath, 'export function untouched() {}\n');
    await indexWorkspace(store, rootDir);
    writeFileSync(neighborPath, 'export function externallyChanged() {}\n');

    const input = { rootDir, file, symbol: 'Box.target' };
    const { hash } = readSymbol(store, input);
    expect(hash).toBe(createHash('sha256').update(body).digest('hex'));
    expect(readSymbol(store, { ...input, includeDeps: true }).hash).toBe(hash);
    const replacement = 'renamed() { return "🎉"; }';
    await editSymbol(store, { ...input, expectedHash: hash, replacement });

    expect(readFileSync(path, 'utf8')).toBe(prefix + replacement + suffix);
    expect(store.findSymbolInFile(file, 'Box.target')).toBeUndefined();
    expect(store.findSymbolInFile(file, 'Box.renamed')).toBeDefined();
    expect(store.findSymbolInFile(file, 'Box.neighbor')).toBeDefined();
    expect(store.findSymbolInFile('neighbor.ts', 'untouched')).toBeDefined();
    expect(store.findSymbolInFile('neighbor.ts', 'externallyChanged')).toBeUndefined();
  });

  it('fails closed when the on-disk declaration changed since the read', async () => {
    const path = join(rootDir, file);
    writeFileSync(path, 'function target() { return 1; }\n');
    await indexWorkspace(store, rootDir);
    const input = { rootDir, file, symbol: 'target' };
    const { hash } = readSymbol(store, input);
    const changed = 'function target() { return 2; }\n';
    writeFileSync(path, changed);

    await expect(editSymbol(store, { ...input, expectedHash: hash, replacement: '' })).rejects.toThrow(/hash mismatch/i);
    expect(readFileSync(path, 'utf8')).toBe(changed);
  });

  it('rejects a second concurrent edit based on the same hash', async () => {
    const path = join(rootDir, file);
    writeFileSync(path, 'function target() {}\n');
    await indexWorkspace(store, rootDir);
    const input = { rootDir, file, symbol: 'target' };
    const { hash } = readSymbol(store, input);
    const first = 'function target() { return 1; }';
    const results = await Promise.allSettled([
      editSymbol(store, { ...input, expectedHash: hash, replacement: first }),
      editSymbol(store, { ...input, expectedHash: hash, replacement: '' }),
    ]);
    expect(results).toEqual([
      { status: 'fulfilled', value: undefined },
      { status: 'rejected', reason: expect.objectContaining({ message: expect.stringMatching(/hash mismatch/i) }) },
    ]);
    expect(readFileSync(path, 'utf8')).toBe(`${first}\n`);
  });
});

describe('editSymbols', () => {
  let rootDir: string;
  let db: ReturnType<typeof openDatabase>;
  let store: SymbolStore;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'cgk-edit-many-'));
    db = openDatabase(':memory:');
    store = new SymbolStore(db);
  });

  afterEach(() => {
    db.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('applies multiple disjoint edits in one file and across files, then verifies', async () => {
    const first = 'function alpha() { return 1; }\nfunction beta() { return 2; }\n';
    const second = 'export function gamma() { return 3; }\n';
    writeFileSync(join(rootDir, 'one.ts'), first);
    writeFileSync(join(rootDir, 'two.ts'), second);
    await indexWorkspace(store, rootDir);
    const alpha = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'alpha' }).hash;
    const beta = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'beta' }).hash;
    const gamma = readSymbol(store, { rootDir, file: 'two.ts', symbol: 'gamma' }).hash;
    let verified = false;

    await editSymbols(store, [
      { rootDir, file: 'one.ts', symbol: 'alpha', expectedHash: alpha, replacement: 'function alpha() { return 10; }' },
      { rootDir, file: 'one.ts', symbol: 'beta', expectedHash: beta, replacement: 'function beta() { return 20; }' },
      { rootDir, file: 'two.ts', symbol: 'gamma', expectedHash: gamma, replacement: 'function gamma() { return 30; }' },
    ], async () => {
      verified = true;
      expect(store.findSymbolInFile('one.ts', 'alpha')).toBeDefined();
      expect(store.getFileMeta('two.ts')?.sha256).toBe(createHash('sha256')
        .update(readFileSync(join(rootDir, 'two.ts'))).digest('hex'));
    });

    expect(verified).toBe(true);
    expect(readFileSync(join(rootDir, 'one.ts'), 'utf8'))
      .toBe('function alpha() { return 10; }\nfunction beta() { return 20; }\n');
    expect(readFileSync(join(rootDir, 'two.ts'), 'utf8')).toBe('export function gamma() { return 30; }\n');
  });

  it('preflights all hashes before changing any source', async () => {
    writeFileSync(join(rootDir, 'one.ts'), 'function alpha() {}\nfunction beta() {}\n');
    await indexWorkspace(store, rootDir);
    const alpha = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'alpha' }).hash;

    await expect(editSymbols(store, [
      { rootDir, file: 'one.ts', symbol: 'alpha', expectedHash: alpha, replacement: 'function alpha() { return 1; }' },
      { rootDir, file: 'one.ts', symbol: 'beta', expectedHash: '0'.repeat(64), replacement: '' },
    ])).rejects.toThrow(/hash mismatch/i);
    expect(readFileSync(join(rootDir, 'one.ts'), 'utf8')).toBe('function alpha() {}\nfunction beta() {}\n');
  });

  it('rejects duplicate and overlapping edits before writing', async () => {
    const source = 'class Box { target() {} }\n';
    writeFileSync(join(rootDir, 'one.ts'), source);
    await indexWorkspace(store, rootDir);
    const target = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'Box.target' }).hash;
    const duplicate = { rootDir, file: 'one.ts', symbol: 'Box.target', expectedHash: target, replacement: 'target() { return 1; }' };
    await expect(editSymbols(store, [duplicate, duplicate])).rejects.toThrow(/duplicate/i);

    const box = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'Box' }).hash;
    await expect(editSymbols(store, [
      duplicate,
      { rootDir, file: 'one.ts', symbol: 'Box', expectedHash: box, replacement: 'class Box {}' },
    ])).rejects.toThrow(/overlapping/i);
    expect(readFileSync(join(rootDir, 'one.ts'), 'utf8')).toBe(source);
  });

  it('rolls back files and index when verification throws', async () => {
    const originalA = 'function alpha() {}\n';
    const originalB = 'function beta() {}\n';
    const pathA = join(rootDir, 'one.ts');
    const pathB = join(rootDir, 'two.ts');
    writeFileSync(pathA, originalA);
    writeFileSync(pathB, originalB);
    await indexWorkspace(store, rootDir);
    const alpha = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'alpha' }).hash;
    const beta = readSymbol(store, { rootDir, file: 'two.ts', symbol: 'beta' }).hash;

    await expect(editSymbols(store, [
      { rootDir, file: 'one.ts', symbol: 'alpha', expectedHash: alpha, replacement: 'function alpha() { return 1; }' },
      { rootDir, file: 'two.ts', symbol: 'beta', expectedHash: beta, replacement: 'function beta() { return 2; }' },
    ], async () => { throw new Error('verification failed'); })).rejects.toThrow('verification failed');

    expect(readFileSync(pathA, 'utf8')).toBe(originalA);
    expect(readFileSync(pathB, 'utf8')).toBe(originalB);
    expect(store.getFileMeta('one.ts')?.sha256).toBe(createHash('sha256').update(originalA).digest('hex'));
    expect(store.getFileMeta('two.ts')?.sha256).toBe(createHash('sha256').update(originalB).digest('hex'));
  });

  it('does not overwrite a concurrent source change during rollback', async () => {
    const originalA = 'function alpha() {}\n';
    const originalB = 'function beta() {}\n';
    const pathA = join(rootDir, 'one.ts');
    const pathB = join(rootDir, 'two.ts');
    writeFileSync(pathA, originalA);
    writeFileSync(pathB, originalB);
    await indexWorkspace(store, rootDir);
    const alpha = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'alpha' }).hash;
    const beta = readSymbol(store, { rootDir, file: 'two.ts', symbol: 'beta' }).hash;
    const concurrent = 'function beta() { return "external"; }\n';

    await expect(editSymbols(store, [
      { rootDir, file: 'one.ts', symbol: 'alpha', expectedHash: alpha, replacement: 'function alpha() { return 1; }' },
      { rootDir, file: 'two.ts', symbol: 'beta', expectedHash: beta, replacement: 'function beta() { return 2; }' },
    ], async () => {
      writeFileSync(pathB, concurrent);
      throw new Error('verification failed');
    })).rejects.toThrow('verification failed');

    expect(readFileSync(pathA, 'utf8')).toBe(originalA);
    expect(readFileSync(pathB, 'utf8')).toBe(concurrent);
    expect(store.getFileMeta('two.ts')?.sha256).toBe(createHash('sha256').update(concurrent).digest('hex'));
  });

  it('detects a verifier source change, preserves it, reports incomplete rollback, and refreshes the index', async () => {
    const originalA = 'function alpha() {}\n';
    const originalB = 'function beta() {}\n';
    const pathA = join(rootDir, 'one.ts');
    const pathB = join(rootDir, 'two.ts');
    writeFileSync(pathA, originalA);
    writeFileSync(pathB, originalB);
    await indexWorkspace(store, rootDir);
    const alpha = readSymbol(store, { rootDir, file: 'one.ts', symbol: 'alpha' }).hash;
    const beta = readSymbol(store, { rootDir, file: 'two.ts', symbol: 'beta' }).hash;
    const external = 'function beta() { return "written by verifier"; }\n';

    let failure: unknown;
    try {
      await editSymbols(store, [
        { rootDir, file: 'one.ts', symbol: 'alpha', expectedHash: alpha, replacement: 'function alpha() { return 1; }' },
        { rootDir, file: 'two.ts', symbol: 'beta', expectedHash: beta, replacement: 'function beta() { return 2; }' },
      ], async () => { writeFileSync(pathB, external); });
    } catch (error) { failure = error; }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as Error).message).toMatch(/two\.ts/);
    expect((failure as Error).message).toMatch(/verification changed/i);
    expect(readFileSync(pathA, 'utf8')).toBe(originalA);
    expect(readFileSync(pathB, 'utf8')).toBe(external);
    expect(store.getFileMeta('one.ts')?.sha256).toBe(createHash('sha256').update(originalA).digest('hex'));
    expect(store.getFileMeta('two.ts')?.sha256).toBe(createHash('sha256').update(external).digest('hex'));
    expect(store.findSymbolInFile('two.ts', 'beta')).toBeDefined();
  });
});

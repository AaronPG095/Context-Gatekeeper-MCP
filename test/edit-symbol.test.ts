import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { editSymbol } from '../src/tools/edit-symbol.js';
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

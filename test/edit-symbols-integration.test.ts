import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { createGatekeeperServer } from '../src/server.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { readSymbol } from '../src/tools/read-symbol.js';

const CLI_PATH = resolve('src/cli.ts');

describe('transactional edit_symbols surfaces', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('exposes MCP batching, runs verification, and rolls files back when verification fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'contextplane-edit-mcp-'));
    dirs.push(root);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'a.ts'), 'export function alpha() { return 1; }\n');
    writeFileSync(join(root, 'src', 'b.ts'), 'export function beta() { return 2; }\n');
    const instance = createGatekeeperServer({ rootDir: root, dbPath: ':memory:' });
    const client = new Client({ name: 'edit-symbols-integration', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await instance.server.connect(serverTransport);
      await client.connect(clientTransport);
      const tools = await client.listTools();
      expect(tools.tools.map(({ name }) => name)).toContain('edit_symbols');

      const readHash = async (file: string, symbol: string) => {
        const result = await client.callTool({ name: 'read_symbol', arguments: { file, symbol } });
        const text = (result.content as Array<{ text: string }>)[0].text;
        const hash = /^## .* hash=([a-f0-9]{64})$/m.exec(text)?.[1];
        expect(hash).toBeDefined();
        return hash!;
      };
      const args = {
        edits: [
          { file: 'src/a.ts', symbol: 'alpha', expected_hash: await readHash('src/a.ts', 'alpha'), replacement: 'function alpha() { return 10; }' },
          { file: 'src/b.ts', symbol: 'beta', expected_hash: await readHash('src/b.ts', 'beta'), replacement: 'function beta() { return 20; }' },
        ],
        verify_command: 'node -e "process.exit(0)"',
      };
      const applied = await client.callTool({ name: 'edit_symbols', arguments: args });
      expect(applied.isError).toBeFalsy();
      expect((applied.content as Array<{ text: string }>)[0].text).toContain('Edited 2 symbols and verified');
      expect(readFileSync(join(root, 'src', 'a.ts'), 'utf8')).toBe('export function alpha() { return 10; }\n');
      expect(readFileSync(join(root, 'src', 'b.ts'), 'utf8')).toBe('export function beta() { return 20; }\n');
      const beforeFailure = ['src/a.ts', 'src/b.ts'].map((file) => readFileSync(join(root, file), 'utf8'));

      const failed = await client.callTool({
        name: 'edit_symbols',
        arguments: {
          edits: [
            { ...args.edits[0], expected_hash: await readHash('src/a.ts', 'alpha'), replacement: 'function alpha() { return 11; }' },
            { ...args.edits[1], expected_hash: await readHash('src/b.ts', 'beta'), replacement: 'function beta() { return 21; }' },
          ],
          verify_command: 'node -e "process.exit(9)"',
        },
      });
      expect(failed.isError).toBe(true);
      expect(['src/a.ts', 'src/b.ts'].map((file) => readFileSync(join(root, file), 'utf8'))).toEqual(beforeFailure);
      expect(instance.db.prepare("SELECT tool FROM tool_events WHERE tool = 'edit_symbols'").all()).toEqual([
        { tool: 'edit_symbols' },
      ]);
    } finally {
      await client.close();
      await instance.close();
    }
  }, 15_000);

  it('accepts a CLI JSON edits file and rolls back a failing --verify command', async () => {
    const root = mkdtempSync(join(tmpdir(), 'contextplane-edit-cli-'));
    dirs.push(root);
    mkdirSync(join(root, 'src'));
    const file = join(root, 'src', 'cli.ts');
    const original = 'export function cliTarget() { return 3; }\n';
    writeFileSync(file, original);
    const dbPath = join(root, 'index.db');
    const editsFile = join(root, 'edits.json');
    const db = openDatabase(dbPath);
    let expectedHash: string;
    try {
      const store = new SymbolStore(db);
      await indexWorkspace(store, root);
      expectedHash = readSymbol(store, { rootDir: root, file: 'src/cli.ts', symbol: 'cliTarget' }).hash;
    } finally {
      db.close();
    }
    const run = (verify: string) => execFileSync(process.execPath, [
      '--no-warnings', '--import', 'tsx', CLI_PATH, '--root', root, '--db', dbPath,
      'edit-symbols', editsFile, '--verify', verify,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

    writeFileSync(editsFile, JSON.stringify([{
      file: 'src/cli.ts', symbol: 'cliTarget',
      expected_hash: expectedHash!, replacement: 'function cliTarget() { return 30; }',
    }]));
    expect(() => run('node -e "process.exit(9)"')).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(run('node -e "process.exit(0)"')).toContain('Edited 1 symbol and verified');
    expect(readFileSync(file, 'utf8')).toBe('export function cliTarget() { return 30; }\n');
  });
});

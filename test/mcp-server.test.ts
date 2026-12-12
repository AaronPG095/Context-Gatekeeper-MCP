import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ErrorCode,
  ProgressNotificationSchema,
  ResourceListChangedNotificationSchema,
  type ProgressNotificationParams,
} from '@modelcontextprotocol/sdk/types.js';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { afterEach, describe, expect, it } from 'vitest';
import { createGatekeeperServer } from '../src/server.js';

const CLI_PATH = resolve(process.cwd(), 'dist', 'src', 'cli.js');
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

describe('MCP stdio server & CLI proxy E2E', () => {
  const tempDirs: string[] = [];
  const transports: StdioClientTransport[] = [];

  afterEach(async () => {
    while (transports.length > 0) {
      await transports.pop()!.close().catch(() => {});
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('exposes 8 low-schema-token tools and executes compression + AST tools over stdio', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-mcp-e2e-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
      join(dir, 'src', 'greeter.ts'),
      [
        'export class Greeter {',
        '  greet(name: string): string {',
        '    return `Hello, ${name}!`;',
        '  }',
        '}',
        'export function runGreet(): string {',
        '  return new Greeter().greet("world");',
        '}',
      ].join('\n'),
    );
    writeFileSync(join(dir, 'src', 'zz-task.ts'), 'export function task() {}\n');

    const dbPath = join(dir, '.contextplane', 'index.db');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, '--root', dir, '--db', dbPath],
      env: process.env as Record<string, string>,
      stderr: 'pipe',
    });
    transports.push(transport);

    let stderrText = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    const client = new Client({ name: 'cgk-test-client', version: '0.1.0' });
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe('contextplane');
    expect(client.getServerVersion()?.version).toBe(packageVersion);

    const toolList = await client.listTools();
    const { tools } = toolList;
    expect(tools.map((t) => t.name).sort()).toEqual([
      'edit_symbol',
      'edit_symbols',
      'fetch_chunk',
      'find_references',
      'read_symbol',
      'repo_map',
      'run_compact',
      'symbol_outline',
    ]);

    for (const { name, annotations } of tools) {
      const readOnly = name !== 'run_compact' && name !== 'edit_symbol' && name !== 'edit_symbols';
      expect(annotations, name).toMatchObject({
        readOnlyHint: readOnly,
        openWorldHint: name === 'run_compact' || name === 'edit_symbols',
        ...(readOnly ? {} : {
          destructiveHint: name === 'run_compact' || name === 'edit_symbols', idempotentHint: false,
        }),
      });
    }

    const schemaTokens = encode(JSON.stringify(toolList)).length;
    expect(schemaTokens, `tools/list serialized to ${schemaTokens} o200k_base tokens`).toBeLessThan(900);

    const impact = execFileSync(process.execPath, [
      CLI_PATH, '--root', dir, '--db', dbPath, 'impact', 'src/greeter.ts', 'Greeter',
    ], { encoding: 'utf8' });
    expect(JSON.parse(impact)).toEqual({
      callers: [{ rel_path: 'src/greeter.ts', qualified_name: 'runGreet', start_line: 6, depth: 1 }],
      tests: [],
    });
    const mapSchema = tools.find((tool) => tool.name === 'repo_map')!.inputSchema;
    expect(mapSchema.properties?.focus_files).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(mapSchema.required ?? []).not.toContain('focus_files');

    expect(await client.listResourceTemplates()).toEqual({
      resourceTemplates: [{
        name: 'artifact',
        uriTemplate: 'artifact://{id}',
        mimeType: 'text/plain',
        description: 'Stored command output.',
      }],
    });
    expect((await client.listResources()).resources).toEqual([]);

    const notifications: ProgressNotificationParams[] = [];
    let resourceListChanges = 0;
    const receive = transport.onmessage;
    transport.onmessage = (message) => {
      const parsed = ProgressNotificationSchema.safeParse(message);
      if (parsed.success) notifications.push(parsed.data.params);
      if (ResourceListChangedNotificationSchema.safeParse(message).success) resourceListChanges += 1;
      receive?.(message);
    };

    // 1. run_compact -> fetch_chunk
    writeFileSync(
      join(dir, 'emit.mjs'),
      "for (let i = 1; i <= 12; i++) console.log(i === 7 ? 'ERR_MCP: boom' : 'ok ' + i);\n",
    );
    const runRes = await client.callTool({
      name: 'run_compact',
      arguments: {
        command: 'node emit.mjs',
      },
    }, undefined, { onprogress: () => {} });
    const runText = (runRes.content as Array<{ text: string }>)[0].text;
    const match = runText.match(/artifact_id=(art_[0-9a-f]{8})/);
    expect(match).not.toBeNull();
    expect(notifications.map(({ progress, total, message }) => [progress, total, message])).toEqual([
      [1, 2, 'Running command'],
      [2, 2, 'Output stored'],
    ]);
    expect(notifications[0].progressToken).toBe(notifications[1].progressToken);
    expect(resourceListChanges).toBe(1);

    const uri = `artifact://${match![1]}`;
    expect((await client.listResources()).resources).toEqual([
      expect.objectContaining({ uri, name: match![1], mimeType: 'text/plain' }),
    ]);
    expect((await client.readResource({ uri })).contents).toEqual([{
      uri,
      mimeType: 'text/plain',
      text: Array.from({ length: 12 }, (_, i) => i === 6 ? 'ERR_MCP: boom\n' : `ok ${i + 1}\n`).join(''),
    }]);
    await expect(client.readResource({ uri: 'artifact://missing' })).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
    });

    const fetchRes = await client.callTool({
      name: 'fetch_chunk',
      arguments: {
        artifact_id: match![1],
        query: 'ERR_MCP',
        context_lines: 1,
      },
    });
    const fetchText = (fetchRes.content as Array<{ text: string }>)[0].text;
    expect(fetchText).toContain('*L7: ERR_MCP: boom');

    // 2. repo_map -> symbol_outline -> read_symbol -> find_references (auto-indexed)
    const mapRes = await client.callTool(
      { name: 'repo_map', arguments: {} },
      undefined,
      { onprogress: () => {} },
    );
    const mapText = (mapRes.content as Array<{ text: string }>)[0].text;
    expect(mapText).toContain('src/greeter.ts');
    expect(notifications.slice(2).map(({ progress, total, message }) => [progress, total, message])).toEqual([
      [1, 2, 'Preparing repository index'],
      [2, 2, 'Repository map ready'],
    ]);
    expect(notifications[2].progressToken).toBe(notifications[3].progressToken);
    expect(notifications[0].progressToken).not.toBe(notifications[2].progressToken);

    const focusRequest = { name: 'repo_map', arguments: { focus_files: ['src/zz-task.ts'], limit: 1 } };
    const focused = await client.callTool(focusRequest);
    expect((focused.content as Array<{ text: string }>)[0].text).toMatch(/^src\/zz-task\.ts/);
    expect(await client.callTool(focusRequest)).toEqual(focused);

    await client.callTool({ name: 'run_compact', arguments: { command: 'node emit.mjs' } });
    const searchMap = await client.callTool({
      name: 'repo_map',
      arguments: { query: 'greet' },
    });
    expect((searchMap.content as Array<{ text: string }>)[0].text).toContain('Greeter.greet');
    expect(notifications).toHaveLength(4);

    const outlineRes = await client.callTool({
      name: 'symbol_outline',
      arguments: { file: 'src/greeter.ts' },
    });
    const outlineText = (outlineRes.content as Array<{ text: string }>)[0].text;
    expect(outlineText).toContain('Greeter.greet');

    const readRes = await client.callTool({
      name: 'read_symbol',
      arguments: {
        file: 'src/greeter.ts',
        symbols: ['Greeter.greet', 'runGreet'],
        include_deps: true,
      },
    });
    const readText = (readRes.content as Array<{ text: string }>)[0].text;
    expect(readText).toContain('return `Hello, ${name}!`;');
    expect(readText).toContain('return new Greeter().greet("world");');
    expect(readText).toContain('## Dependencies (1-hop)');

    const refsRes = await client.callTool({
      name: 'find_references',
      arguments: { symbol: 'Greeter' },
    });
    const refsText = (refsRes.content as Array<{ text: string }>)[0].text;
    expect(refsText).toContain('src/greeter.ts:L7');

    const hash = /^## Greeter\.greet .* hash=([a-f0-9]{64})$/m.exec(readText)?.[1];
    expect(hash).toBeDefined();
    const edit = {
      name: 'edit_symbol',
      arguments: {
        file: 'src/greeter.ts', symbol: 'Greeter.greet', expected_hash: hash,
        replacement: 'welcome(name: string): string { return name; }',
      },
    };
    const target = join(dir, 'src', 'greeter.ts');
    const before = readFileSync(target, 'utf8');
    expect((await client.callTool({ ...edit, arguments: { ...edit.arguments, expected_hash: '0'.repeat(64) } })).isError)
      .toBe(true);
    expect(readFileSync(target, 'utf8')).toBe(before);
    expect((await client.callTool(edit)).isError).toBeFalsy();
    const afterEdit = await client.callTool({ name: 'symbol_outline', arguments: { file: 'src/greeter.ts' } });
    const afterEditText = (afterEdit.content as Array<{ text: string }>)[0].text;
    expect(afterEditText).toContain('Greeter.welcome');
    expect(afterEditText).not.toContain('Greeter.greet');

    // ExperimentalWarning should be suppressed cleanly.
    expect(stderrText).not.toContain('ExperimentalWarning');
  }, 15_000);

  it('supports CLI proxy run and fetch and discovers its stored artifact over MCP', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-cli-proxy-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'cli.db');
    const runOut = execFileSync(
      process.execPath,
      [CLI_PATH, '--root', dir, '--db', dbPath, 'run', 'node -e "console.log(\'hello cli\')"'],
      { encoding: 'utf8' },
    );
    const idMatch = runOut.match(/artifact_id=(art_[0-9a-f]{8})/);
    expect(idMatch).not.toBeNull();
    expect(runOut).toContain('hello cli');

    const fetchOut = execFileSync(
      process.execPath,
      [CLI_PATH, '--root', dir, '--db', dbPath, 'fetch', idMatch![1], '--range', '1..1'],
      { encoding: 'utf8' },
    );
    expect(fetchOut).toContain('L1: hello cli');

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, '--root', dir, '--db', dbPath],
      stderr: 'pipe',
    });
    transports.push(transport);
    const client = new Client({ name: 'cgk-artifact-test', version: '0.1.0' });
    await client.connect(transport);
    const uri = `artifact://${idMatch![1]}`;
    expect((await client.listResources()).resources).toEqual([
      expect.objectContaining({ uri }),
    ]);
    expect((await client.readResource({ uri })).contents).toEqual([
      { uri, mimeType: 'text/plain', text: 'hello cli\n' },
    ]);
  }, 15_000);

  it('bounds artifact previews by lines and UTF-8 bytes and leaves later lines available to fetch_chunk', async () => {
    const instance = createGatekeeperServer({ dbPath: ':memory:' });
    const client = new Client({ name: 'artifact-preview', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const save = (texts: string[]) => instance.artifactStore.saveArtifact({
      command: 'test', cwd: '.', exitCode: 0, durationMs: 1, summaryText: '',
      lines: texts.map((text) => ({ stream: 'stdout', text })),
    }).id;
    try {
      await instance.server.connect(serverTransport);
      await client.connect(clientTransport);
      const read = async (id: string) => {
        const { contents } = await client.readResource({ uri: `artifact://${id}` });
        return contents[0].text as string;
      };
      const manyLines = save(Array.from({ length: 501 }, (_, i) => `line ${i + 1}`));
      const byLines = await read(manyLines);
      expect(byLines.trimEnd().split('\n')).toHaveLength(500);
      expect(byLines).toMatch(/line 499\n\[Artifact truncated.*fetch_chunk/);
      const fetched = await client.callTool({
        name: 'fetch_chunk', arguments: { artifact_id: manyLines, line_range: '501-501' },
      });
      expect(fetched.content).toEqual([expect.objectContaining({ text: expect.stringContaining('line 501') })]);

      const large = save(['a\0' + '😀'.repeat(100_000), 'beyond preview']);
      const byBytes = await read(large);
      expect(Buffer.byteLength(byBytes)).toBeLessThanOrEqual(64 * 1024);
      expect(byBytes).toMatch(/^a\0(?:😀)+\n\[Artifact truncated.*fetch_chunk/);
      expect(byBytes).not.toContain('beyond preview');
      instance.db.prepare('DELETE FROM artifact_previews WHERE artifact_id = ?').run(large);
      expect(await read(large)).toMatch(/^\[Artifact truncated.*fetch_chunk.*\]\n$/);
      const exact = 'x'.repeat(64 * 1024 - 1);
      expect(await read(save([exact]))).toBe(exact + '\n');
    } finally {
      await client.close();
      await instance.close();
    }
  });

  it('navigates a second repo via optional root parameter without polluting it', async () => {
    const dirA = mkdtempSync(join(tmpdir(), 'cgk-repo-a-'));
    const dirB = mkdtempSync(join(tmpdir(), 'cgk-repo-b-'));
    const cacheDir = mkdtempSync(join(tmpdir(), 'cgk-cache-'));
    tempDirs.push(dirA, dirB, cacheDir);

    mkdirSync(join(dirB, 'src'), { recursive: true });
    writeFileSync(
      join(dirB, 'src', 'calc.ts'),
      [
        'export function addNums(a: number, b: number): number {',
        '  return a + b;',
        '}',
        'export function useAdd(): number {',
        '  return addNums(2, 3);',
        '}',
      ].join('\n'),
    );

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, '--root', dirA],
      env: { ...(process.env as Record<string, string>), CONTEXTPLANE_CACHE_DIR: cacheDir },
      stderr: 'pipe',
    });
    transports.push(transport);

    const client = new Client({ name: 'cgk-multi-repo-test', version: '0.1.0' });
    await client.connect(transport);

    const mapB = await client.callTool({ name: 'repo_map', arguments: { root: dirB } });
    expect((mapB.content as Array<{ text: string }>)[0].text).toContain('src/calc.ts');

    const outlineB = await client.callTool({
      name: 'symbol_outline',
      arguments: { file: 'src/calc.ts', root: dirB },
    });
    expect((outlineB.content as Array<{ text: string }>)[0].text).toContain('addNums');

    const readB = await client.callTool({
      name: 'read_symbol',
      arguments: { file: 'src/calc.ts', symbol: 'addNums', root: dirB },
    });
    expect((readB.content as Array<{ text: string }>)[0].text).toContain('return a + b;');

    const refsB = await client.callTool({
      name: 'find_references',
      arguments: { symbol: 'addNums', root: dirB },
    });
    expect((refsB.content as Array<{ text: string }>)[0].text).toContain('src/calc.ts:L5');

    expect(readdirSync(cacheDir).filter((file) => file.endsWith('.db'))).toHaveLength(2);
    for (const root of [dirA, dirB]) {
      expect(existsSync(join(root, '.contextplane'))).toBe(false);
      expect(existsSync(join(root, '.context-gatekeeper'))).toBe(false);
    }
  }, 15_000);
});

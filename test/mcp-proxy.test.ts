import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { gatewayTool } from '../src/proxy/tool-schemas.js';

const cli = resolve('src/cli.ts');
const verboseDescription = 'Detailed documentation. '.repeat(30);
const inputSchema = {
  type: 'object' as const,
  description: verboseDescription,
  properties: {
    description: { type: 'string', description: verboseDescription, enum: ['short', 'large'] },
    nested: {
      type: 'object',
      properties: { value: { type: 'string', description: verboseDescription } },
      required: ['value'],
    },
  },
  required: ['description'],
  additionalProperties: false,
};
const echo = {
  name: 'echo',
  description: verboseDescription,
  inputSchema,
  outputSchema: {
    type: 'object' as const,
    properties: { value: { $ref: '#/$defs/message' } },
    required: ['value'],
    $defs: { message: { type: 'string' } },
  },
};
const largeValue = '0123456789 '.repeat(6500) + 'gatewaysearchmarker';
const rows = Array.from({ length: 60 }, (_, index) => `row ${index}`);
const upstreamProgram = `
const { createInterface } = require('node:readline');
const echo = ${JSON.stringify(echo)};
const largeValue = ${JSON.stringify(largeValue)};
const rows = ${JSON.stringify(rows)};
const input = createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');

input.on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const reply = (result) => send({ id, result });
  if (method === 'initialize') {
    reply({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: process.argv[2], version: '0.1.0' },
    });
  } else if (method === 'ping') {
    reply({});
  } else if (method === 'tools/list') {
    reply(params?.cursor === 'next'
      ? { tools: [{ name: 'fetch_chunk', inputSchema: { type: 'object' } }] }
      : { tools: [echo], nextCursor: 'next' });
  } else if (method === 'tools/call' && params.name === echo.name) {
    const large = params.arguments.description === 'large';
    const value = large ? largeValue : params.arguments.description;
    reply({ content: [{ type: 'text', text: value }], structuredContent: large ? { value, rows } : { value } });
  } else if (method === 'tools/call' && params.name === 'fetch_chunk') {
    reply({ content: [{ type: 'text', text: 'upstream fetch' }] });
  } else {
    send({ id, error: { code: -32601, message: 'Upstream method not found' } });
  }
});
`;

function firstText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content;
  if (!Array.isArray(content) || content[0]?.type !== 'text') throw new Error('Expected text result');
  return content[0].text;
}

describe('MCP compression gateway', () => {
  const sessions: { dir: string; transport: StdioClientTransport }[] = [];

  afterEach(async () => {
    for (const { dir, transport } of sessions.splice(0)) {
      await transport.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function connect(...flags: string[]): Promise<Client> {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-gateway-'));
    const fixture = join(dir, 'server.cjs');
    writeFileSync(fixture, upstreamProgram);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', cli, '--root', dir, '--db', join(dir, 'index.db'), 'proxy', ...flags, '--',
        process.execPath, fixture, '--upstream-name'],
      stderr: 'pipe',
    });
    sessions.push({ dir, transport });
    let stderr = '';
    transport.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    const client = new Client({ name: 'gateway-test', version: '1.0.0' });
    try {
      await client.connect(transport);
    } catch (error) {
      throw new Error(`Gateway connection failed. ${stderr.trim()}`, { cause: error });
    }
    return client;
  }

  it('passes through MCP initialization, ping, paginated listing, and small calls', async () => {
    const client = await connect();
    expect(client.getServerVersion()).toEqual({ name: '--upstream-name', version: '0.1.0' });
    expect(await client.ping()).toEqual({});

    const first = await client.listTools();
    expect(first.nextCursor).toBe('next');
    expect(first.tools.map((tool) => tool.name)).toEqual(['echo', 'fetch_chunk']);
    expect(first.tools[0]).toMatchObject({ description: verboseDescription, inputSchema });
    expect((await client.listTools({ cursor: first.nextCursor })).tools.map((tool) => tool.name))
      .toEqual(['contextplane_upstream_fetch_chunk']);

    expect(await client.callTool({ name: 'echo', arguments: { description: 'short' } })).toEqual({
      content: [{ type: 'text', text: 'short' }],
      structuredContent: { value: 'short' },
    });
    expect(await client.listTools()).toEqual(first);
    expect(firstText(await client.callTool({ name: 'contextplane_upstream_fetch_chunk' }))).toBe('upstream fetch');
    await expect(client.callTool({ name: 'unknown' })).rejects.toThrow('Upstream method not found');
  });

  it('spills large results and retrieves the full JSON by cursor or FTS search', async () => {
    const client = await connect();
    await client.listTools();
    const result = await client.callTool({ name: 'echo', arguments: { description: 'large' } });
    const pointer = result.structuredContent;
    expect(pointer).toMatchObject({ artifact_id: expect.any(String), uri: expect.stringMatching(/^artifact:\/\//) });
    expect(firstText(result)).toContain(pointer?.uri);
    expect(firstText(result).length).toBeLessThan(800);

    const artifact_id = pointer?.artifact_id;
    const search = await client.callTool({
      name: 'fetch_chunk', arguments: { artifact_id, query: 'gatewaysearchmarker', context_lines: 0 },
    });
    expect(firstText(search)).toContain('mode=fts_query');
    expect(firstText(search)).toMatch(/\*L\d+:/);

    let cursor: string | undefined;
    let artifact = '';
    for (let page = 0; page < 20; page += 1) {
      const fetched = await client.callTool({ name: 'fetch_chunk', arguments: { artifact_id, cursor } });
      const text = firstText(fetched);
      expect(text.length).toBeLessThanOrEqual(12_000);
      const continuation = /\n\.\.\. \(continue fetch_chunk with cursor="([^"]+)"\)$/.exec(text);
      const body = text.slice(text.indexOf('\n') + 1, continuation?.index);
      artifact += body.replace(/^ L\d+: /gm, '');
      cursor = continuation?.[1];
      if (!cursor) break;
    }
    expect(cursor).toBeUndefined();
    expect(JSON.parse(artifact)).toEqual({
      content: [{ type: 'text', text: largeValue }],
      structuredContent: { value: largeValue, rows },
    });
  });

  it('only shrinks descriptions when requested through the CLI', async () => {
    const client = await connect('--shrink-schemas');
    const { tools: [tool] } = await client.listTools();
    expect(tool.description?.length).toBeLessThan(verboseDescription.length);
    expect(tool.inputSchema).toEqual(gatewayTool(echo, true).inputSchema);
  });

  it('preserves parameter names, nested required fields, and validation rules when shrinking', () => {
    const compact = gatewayTool(echo, true).inputSchema;
    const shortened = expect.stringMatching(/^Detailed documentation\..{1,137}…$/);
    expect(compact).toEqual({
      ...inputSchema,
      description: shortened,
      properties: {
        description: { ...inputSchema.properties.description, description: shortened },
        nested: {
          ...inputSchema.properties.nested,
          properties: { value: { type: 'string', description: shortened } },
        },
      },
    });
    expect(inputSchema.properties.description.description).toBe(verboseDescription);
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { startHttpServer } from '../src/http/server.js';

async function fixture(token?: string) {
  const rootDir = mkdtempSync(join(tmpdir(), 'contextplane-http-'));
  writeFileSync(join(rootDir, 'sample.ts'), 'export function greeting() { return "hello"; }');
  const server = await startHttpServer({ rootDir, dbPath: ':memory:', port: 0, token });
  const client = new Client({ name: 'http-test', version: '1' });
  const connect = async (authorization?: string) => {
    const transport = new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: authorization ? { headers: { authorization } } : undefined,
    });
    await client.connect(transport);
    return transport;
  };
  return { ...server, client, connect, async cleanup() {
    await client.close();
    await server.close();
    rmSync(rootDir, { recursive: true, force: true });
  } };
}

afterEach(() => vi.unstubAllEnvs());

it('initializes on loopback, lists compact tools, calls a workspace tool and deletes the session', async () => {
  vi.stubEnv('CONTEXTPLANE_HTTP_TOKEN', undefined);
  const app = await fixture();
  onTestFinished(app.cleanup);
  expect(new URL(app.url).hostname).toBe('127.0.0.1');
  const transport = await app.connect();
  expect(app.client.getServerVersion()?.name).toBe('contextplane');
  const id = transport.sessionId!;
  expect(id).toBeTruthy();
  const list = await app.client.listTools();
  expect(encode(JSON.stringify(list)).length).toBeLessThan(900);
  const result = await app.client.callTool({ name: 'symbol_outline', arguments: { file: 'sample.ts' } });
  expect(result.isError).toBeFalsy();
  expect(JSON.stringify(result.content)).toContain('greeting');
  await transport.terminateSession();
  expect((await fetch(app.url, { method: 'DELETE', headers: { 'mcp-session-id': id } })).status).toBe(404);
});

it.each([undefined, 'override'])('protects every method with bearer auth (override %s)', async (token) => {
  vi.stubEnv('CONTEXTPLANE_HTTP_TOKEN', 'environment');
  const app = await fixture(token);
  onTestFinished(app.cleanup);
  for (const method of ['GET', 'POST', 'DELETE']) {
    const denied = await fetch(app.url, { method });
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate')).toBe('Bearer');
  }
  const headers = { authorization: token ? 'Bearer environment' : 'Bearer incorrect' };
  expect((await fetch(app.url, { method: 'POST', headers })).status).toBe(401);
  await app.connect('Bearer ' + (token ?? 'environment'));
  expect((await app.client.listTools()).tools.length).toBeGreaterThan(0);
});

it('closes an active session and stops accepting connections', async () => {
  vi.stubEnv('CONTEXTPLANE_HTTP_TOKEN', undefined);
  const app = await fixture();
  onTestFinished(app.cleanup);
  await app.connect();
  await Promise.all([app.close(), app.close()]);
  await expect(fetch(app.url)).rejects.toThrow();
});

it('accepts a standalone SSE stream and keeps the session usable after cancellation', async () => {
  vi.stubEnv('CONTEXTPLANE_HTTP_TOKEN', undefined);
  const app = await fixture();
  onTestFinished(app.cleanup);
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const init = await fetch(app.url, {
    method: 'POST', headers,
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    }),
  });
  expect(await init.text()).toContain('contextplane');
  const session = { 'mcp-session-id': init.headers.get('mcp-session-id')! };
  const ready = await fetch(app.url, {
    method: 'POST', headers: { ...headers, ...session },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  expect(ready.status).toBe(202);
  const stream = await fetch(app.url, { headers: { ...session, accept: 'text/event-stream' }, signal: AbortSignal.timeout(4000) });
  expect(stream.headers.get('content-type')).toContain('text/event-stream');
  await stream.body!.cancel();
  expect((await fetch(app.url, { method: 'DELETE', headers: session })).status).toBe(200);
});

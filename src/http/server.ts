import { randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createGatekeeperServer, type GatekeeperServerOptions } from '../server.js';

interface HttpOptions extends GatekeeperServerOptions {
  host?: string;
  port?: number;
  token?: string;
}

export async function startHttpServer({
  host = '127.0.0.1', port = 3000, token = process.env.CONTEXTPLANE_HTTP_TOKEN, ...options
}: HttpOptions = {}) {
  if (token !== undefined && !token.trim()) throw new Error('Empty HTTP token');
  const secret = token && Buffer.from(token);
  const workspace = createGatekeeperServer(options);
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.url !== '/mcp') return res.writeHead(404).end();
    // Restrict loopback Host headers to prevent DNS rebinding.
    const local = req.socket.localAddress;
    if (local === '127.0.0.1' || local === '::1') {
      const authority = req.headers.host?.toLowerCase().replace(/:\d+$/, '');
      if (!authority || !['localhost', '127.0.0.1', '[::1]', host.toLowerCase()].includes(authority)) {
        return res.writeHead(403).end();
      }
    }
    // This endpoint is for native MCP clients. Reject browser cross-origin access.
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      return res.writeHead(403).end();
    }
    if (secret) {
      const supplied = Buffer.from(/^Bearer +(.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '');
      if (supplied.length !== secret.length || !timingSafeEqual(secret, supplied)) {
        return res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      }
    }
    if (!['POST', 'GET', 'DELETE'].includes(req.method ?? '')) {
      return res.writeHead(405, { Allow: 'POST, GET, DELETE' }).end();
    }
    const id = req.headers['mcp-session-id'];
    if (id !== undefined) {
      const transport = typeof id === 'string' && sessions.get(id);
      if (!transport) return res.writeHead(404).end();
      return transport.handleRequest(req, res);
    }
    if (req.method !== 'POST') return res.writeHead(400).end();

    const session = workspace.createSession();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (key) => { sessions.set(key, transport); },
      onsessionclosed: (key) => { sessions.delete(key); },
    });
    try {
      await session.connect(transport);
      await transport.handleRequest(req, res);
    } finally {
      // Failed initialization never receives a DELETE.
      if (!transport.sessionId) await session.close();
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    });
  });
  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (error) {
    await workspace.close();
    throw error;
  }
  const address = server.address()!;
  if (typeof address === 'string') throw new Error('Expected TCP address');
  const hostname = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  let closing: Promise<void> | undefined;
  async function shutdown() {
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    sessions.clear();
    await Promise.all([stopped, workspace.close()]);
  }
  return { url: `http://${hostname}:${address.port}/mcp`, close: () => closing ??= shutdown() };
}

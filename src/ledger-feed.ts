import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createBudgetReader } from './store/budget.js';

const POLL_INTERVAL_MS = 1_000;

export interface LedgerFeedOptions {
  rootDir: string;
  dbPath?: string;
  all?: boolean;
  sessionId?: string;
  budget: number;
  port: number;
}

export interface LedgerFeedServer {
  url: string;
  close(): Promise<void>;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}

function sendMethodNotAllowed(response: ServerResponse): void {
  response.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' });
  response.end();
}

/** Serve the current token budget on loopback and stream changes to local clients. */
export async function startLedgerFeed(options: LedgerFeedOptions): Promise<LedgerFeedServer> {
  const readBudget = createBudgetReader(options);
  const clients = new Set<ServerResponse>();
  let latestJson: string | undefined;
  let listenPort: number | undefined;
  let pollTimer: NodeJS.Timeout | undefined;
  let closed = false;

  const snapshot = () => {
    const value = readBudget();
    return { value, json: JSON.stringify(value) };
  };

  const broadcast = (json: string): void => {
    const frame = `event: budget\ndata: ${json}\n\n`;
    for (const client of clients) {
      // A slow reader must not make an unbounded per-client response buffer.
      if (!client.write(frame)) {
        client.destroy();
        removeClient(client);
      }
    }
  };

  const publishChanges = (): void => {
    if (closed || clients.size === 0) return;
    try {
      const current = snapshot();
      if (current.json === latestJson) return;
      latestJson = current.json;
      broadcast(current.json);
    } catch {
      // Keep the shared poller alive; the next pass can recover from transient DB errors.
    }
  };

  const removeClient = (response: ServerResponse): void => {
    clients.delete(response);
    if (clients.size === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const host = request.headers.host?.toLowerCase();
    if (listenPort === undefined || ![`127.0.0.1:${listenPort}`, `localhost:${listenPort}`].includes(host ?? '')) {
      sendJson(response, 403, { error: 'Host is not allowed.' });
      return;
    }
    // Browser origins can otherwise use localhost as a cross-origin data source.
    if (request.headers.origin !== undefined) {
      sendJson(response, 403, { error: 'Origin requests are not allowed.' });
      return;
    }
    if (request.method !== 'GET') {
      sendMethodNotAllowed(response);
      return;
    }
    const path = request.url;
    if (path === '/budget') {
      try {
        const current = snapshot();
        sendJson(response, 200, current.value);
      } catch {
        sendJson(response, 500, { error: 'Unable to read the current budget.' });
      }
      return;
    }
    if (path !== '/events') {
      sendJson(response, 404, { error: 'Not found.' });
      return;
    }

    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    });
    response.flushHeaders();
    response.once('close', () => removeClient(response));
    request.once('aborted', () => response.destroy());

    try {
      const current = snapshot();
      if (latestJson !== undefined && current.json !== latestJson) {
        latestJson = current.json;
        broadcast(current.json);
      } else if (latestJson === undefined) {
        latestJson = current.json;
      }
      clients.add(response);
      if (!response.write(`event: budget\ndata: ${current.json}\n\n`)) {
        response.destroy();
        removeClient(response);
        return;
      }
    } catch {
      response.destroy();
      removeClient(response);
      return;
    }
    if (!pollTimer) pollTimer = setInterval(publishChanges, POLL_INTERVAL_MS);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error('Ledger feed did not bind to a TCP port.');
  }
  listenPort = address.port;

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      if (closed) return;
      closed = true;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = undefined;
      for (const client of clients) client.end();
      clients.clear();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}

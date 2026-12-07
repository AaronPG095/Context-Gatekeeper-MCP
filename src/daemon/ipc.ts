import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createGatekeeperServer, type GatekeeperServerOptions } from '../server.js';
import { getDefaultDbPath } from '../store/db.js';

const KEY_BYTES = 32;
const AUTH_TIMEOUT_MS = 5_000;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 20);
}

function endpoint(options: GatekeeperServerOptions, createDirectory = false) {
  const { uid, homedir } = userInfo();
  const user = hash(homedir);
  const runtime = process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir, 'AppData', 'Local'), 'Temp')
    : tmpdir();
  const directory = join(runtime, `contextplane-${user}`);
  if (createDirectory) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const info = lstatSync(directory);
  if (!info.isDirectory() || (process.platform !== 'win32' && (info.uid !== uid || (info.mode & 0o077)))) {
    throw new Error(`IPC directory must be private: ${directory}`);
  }
  const root = resolve(options.rootDir ?? process.cwd());
  const db = resolve(options.dbPath ?? getDefaultDbPath(root));
  const identity = JSON.stringify([root, db]);
  const id = hash(process.platform === 'win32' ? identity.toLowerCase() : identity);
  return {
    address: process.platform === 'win32'
      ? `\\\\.\\pipe\\contextplane-${user}-${id}`
      : join(directory, `${id}.sock`),
    keyPath: join(directory, `${id}.key`),
  };
}

function receive(socket: Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, AUTH_TIMEOUT_MS);
    function cleanup() {
      clearTimeout(timer);
      socket.off('readable', read).off('close', fail).off('end', fail).off('error', fail);
    }
    function fail() {
      cleanup();
      reject(new Error('Daemon authentication handshake failed.'));
    }
    function read() {
      const bytes = socket.read(length) as Buffer | null;
      if (!bytes) return;
      cleanup();
      if (bytes.length === length) resolve(bytes);
      else reject(new Error('Incomplete daemon authentication handshake.'));
    }
    socket.on('readable', read).once('close', fail).once('end', fail).once('error', fail);
    read();
  });
}

function proof(key: Buffer, role: 'client' | 'server', clientNonce: Buffer, serverNonce: Buffer): Buffer {
  return createHmac('sha256', key).update(role).update(clientNonce).update(serverNonce).digest();
}

/** Reuses MCP request handling with a distinct protocol session for each socket. */
export async function startDaemon(options: GatekeeperServerOptions = {}) {
  const { address, keyPath } = endpoint(options, true);
  const key = randomBytes(KEY_BYTES);
  const sockets = new Set<Socket>();
  let instance: ReturnType<typeof createGatekeeperServer> | undefined;
  const listener = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    void receive(socket, KEY_BYTES).then(async (clientNonce) => {
      const serverNonce = randomBytes(KEY_BYTES);
      socket.write(Buffer.concat([serverNonce, proof(key, 'server', clientNonce, serverNonce)]));
      const received = await receive(socket, KEY_BYTES);
      if (!timingSafeEqual(received, proof(key, 'client', clientNonce, serverNonce)) || !instance || socket.destroyed) {
        socket.destroy();
        return;
      }
      const session = instance.createSession(true);
      socket.once('close', () => { void session.close(); });
      socket.write('1');
      await session.connect(new StdioServerTransport(socket, socket, { maxBufferSize: 1024 * 1024 }));
      socket.resume();
    }).catch(() => socket.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    const startupError = (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' && process.platform !== 'win32') {
        error.message = `${error.message}. If the daemon was killed and no process owns the socket, remove ${address} and retry.`;
      }
      reject(error);
    };
    listener.once('error', startupError);
    listener.listen(address, () => {
      listener.off('error', startupError);
      resolve();
    });
  });

  const stopListening = () => new Promise<void>((resolve, reject) => {
    listener.close((error) => error ? reject(error) : resolve());
    for (const socket of sockets) socket.destroy();
  });
  try {
    instance = createGatekeeperServer(options);
    // The listener owns the endpoint before replacing any credential left by a crashed process.
    rmSync(keyPath, { force: true });
    writeFileSync(keyPath, key, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    await stopListening();
    await instance?.close();
    throw error;
  }

  let closing: Promise<void> | undefined;
  return {
    address,
    close: () => closing ??= (async () => {
      try {
        rmSync(keyPath, { force: true });
      } finally {
        await stopListening();
        await instance.close();
      }
    })(),
  };
}

/** Authenticate the private IPC channel before sending MCP traffic. */
export async function connectDaemon(options: GatekeeperServerOptions = {}): Promise<Socket> {
  const { address, keyPath } = endpoint(options);
  const key = readFileSync(keyPath);
  if (key.length !== KEY_BYTES) throw new Error('Invalid daemon credential.');
  const socket = createConnection(address);
  socket.on('error', () => socket.destroy());
  try {
    const clientNonce = randomBytes(KEY_BYTES);
    socket.write(clientNonce);
    const challenge = await receive(socket, KEY_BYTES * 2);
    const serverNonce = challenge.subarray(0, KEY_BYTES);
    if (!timingSafeEqual(challenge.subarray(KEY_BYTES), proof(key, 'server', clientNonce, serverNonce))) {
      throw new Error('Daemon authentication failed.');
    }
    const reply = receive(socket, 1);
    socket.write(proof(key, 'client', clientNonce, serverNonce));
    if ((await reply).toString() !== '1') throw new Error('Daemon authentication failed.');
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { indexWatchedPath, indexWorkspace } from '../src/ast/indexer.js';
import type { startDaemon } from '../src/daemon/ipc.js';
import type { createGatekeeperServer } from '../src/server.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { getDefaultDbPath, openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { createWorkspaceSessions } from '../src/workspace-session.js';

const cli = resolve('dist/src/cli.js');
let root: string;
let dbPath: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'contextplane-watch-'));
  dbPath = join(root, '.contextplane', 'index.db');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

it('keeps a leased database open while an accepted request drains', async () => {
  vi.stubEnv('CONTEXTPLANE_CACHE_DIR', join(root, '.contextplane', 'cache'));
  const sessions = createWorkspaceSessions({ rootDir: root, dbPath: ':memory:' });
  const { workspace, attach } = sessions.openSession();
  const closeSession = attach(async () => {});
  const secondary = workspace.getWorkspace(join(root, 'secondary'));
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const request = workspace.track(async () => {
    await gate;
    return secondary.db.prepare('SELECT 1 AS value').get();
  });
  const closing = closeSession();
  try {
    await expect(workspace.track(async () => {})).rejects.toThrow('session is closing');
    finish();
    await expect(request).resolves.toEqual({ value: 1 });
    await closing;
    expect(() => secondary.db.prepare('SELECT 1')).toThrow();
  } finally {
    finish();
    await sessions.close();
    vi.unstubAllEnvs();
  }
});

it('reconciles only a changed subtree and respects ignored paths', async () => {
  const db = openDatabase(':memory:');
  const store = new SymbolStore(db);
  const parsers: Parameters<typeof indexWatchedPath>[3] = new Map();
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'one.ts'), 'export function original() {}');
    writeFileSync(join(root, 'other.ts'), 'export function sibling() {}');
    writeFileSync(join(root, '.gitignore'), 'ignored/\n');
    await indexWorkspace(store, root);

    renameSync(join(root, 'src', 'one.ts'), join(root, 'src', 'two.ts'));
    writeFileSync(join(root, 'src', 'two.ts'), 'export function renamed() {}');
    writeFileSync(join(root, 'other.ts'), 'export function changedSibling() {}');
    mkdirSync(join(root, 'ignored'));
    writeFileSync(join(root, 'ignored', 'source.ts'), 'export const hidden = 3;');

    await indexWatchedPath(store, root, 'src', parsers);
    await indexWatchedPath(store, root, 'ignored/source.ts', parsers);
    expect(store.listFilePaths()).toEqual(['other.ts', 'src/two.ts']);
    expect(store.findSymbolInFile('src/two.ts', 'renamed')).toBeDefined();
    expect(store.findSymbolInFile('other.ts', 'sibling')).toBeDefined();
    expect(store.findSymbolInFile('other.ts', 'changedSibling')).toBeUndefined();
  } finally {
    for (const parser of parsers.values()) parser.delete();
    db.close();
  }
});

it('enables background indexing via the stdio environment flag', async () => {
  const file = join(root, 'main.ts');
  writeFileSync(file, 'export function first() {}');
  const db = openDatabase(dbPath);
  const store = new SymbolStore(db);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'serve', '--root', root, '--db', dbPath],
    env: { CONTEXTPLANE_WATCH: '1', CONTEXTPLANE_DAEMON: '0' },
    stderr: 'inherit',
  });
  const client = new Client({ name: 'watch-stdio', version: '1.0.0' });
  try {
    await client.connect(transport);
    await expect.poll(() => store.findSymbolInFile('main.ts', 'first')).toBeDefined();
    writeFileSync(file, 'export function second() {}');
    await expect.poll(() => store.findSymbolInFile('main.ts', 'second')).toBeDefined();
  } finally {
    await client.close();
    db.close();
  }
});

it('releases a secondary watcher after its last client disconnects and closes the default workspace on shutdown', async () => {
  const { createGatekeeperServer: create } = await import('../dist/src/server.js') as { createGatekeeperServer: typeof createGatekeeperServer };
  const { WorkspaceIndex } = await import('../dist/src/ast/workspace-index.js');
  const closeIndex = vi.spyOn(WorkspaceIndex.prototype, 'close');
  const other = join(root, 'secondary');
  mkdirSync(other);
  vi.stubEnv('CONTEXTPLANE_CACHE_DIR', join(root, '.contextplane', 'cache'));
  writeFileSync(join(other, 'main.ts'), 'export function first() {}');
  const instance = create({ rootDir: root, dbPath, watch: true });
  const clients: Client[] = [];
  const connect = async (session: typeof instance.server) => {
    const client = new Client({ name: 'watch-cleanup', version: '1' });
    clients.push(client);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await session.connect(serverTransport);
    await client.connect(clientTransport);
    return client;
  };
  const map = (client: Client, query: string) =>
    client.callTool({ name: 'repo_map', arguments: { root: other, query } });
  try {
    const primary = await connect(instance.server);
    const first = await connect(instance.createSession(true));
    const second = await connect(instance.createSession(true));
    expect((await map(first, 'first')).isError).toBeFalsy();
    expect((await map(second, 'first')).isError).toBeFalsy();
    const secondaryDb = openDatabase(getDefaultDbPath(other));
    let uri: string;
    try {
      const saved = new ArtifactStore(secondaryDb).saveArtifact({
        command: 'test', cwd: other, exitCode: 0, durationMs: 1, summaryText: '',
        lines: [{ stream: 'stdout', text: 'persisted in secondary workspace' }],
      });
      uri = `artifact://${saved.id}`;
    } finally {
      secondaryDb.close();
    }
    await first.close();
    expect(closeIndex).not.toHaveBeenCalled();
    await second.close();
    await expect.poll(() => closeIndex.mock.calls.length).toBe(1);
    await closeIndex.mock.results[0].value;

    writeFileSync(join(other, 'main.ts'), 'export function reopened() {}');
    const reopened = await connect(instance.createSession(true));
    expect((await reopened.listResources()).resources).toContainEqual(expect.objectContaining({ uri }));
    expect((await reopened.readResource({ uri })).contents).toEqual([
      { uri, mimeType: 'text/plain', text: 'persisted in secondary workspace\n' },
    ]);
    expect((await map(reopened, 'reopened')).content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('reopened') }),
    ]);
    await primary.close();
    await expect.poll(() => closeIndex.mock.calls.length).toBe(3);
    await instance.close();
    expect(() => instance.db.prepare('SELECT 1')).toThrow();
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await instance.close();
    closeIndex.mockRestore();
    vi.unstubAllEnvs();
  }
});

it('relays eight MCP clients to one daemon and indexes saves without an MCP request', async () => {
  // Use the built daemon so the worker runs the same JavaScript shipped with the CLI.
  const moduleUrl = new URL('../dist/src/daemon/ipc.js', import.meta.url).href;
  const { startDaemon: start } = await import(moduleUrl) as { startDaemon: typeof startDaemon };
  const file = join(root, 'main.ts');
  writeFileSync(file, 'export function original() {}');
  const db = openDatabase(dbPath);
  const store = new SymbolStore(db);
  const options = { rootDir: root, dbPath, watch: true };
  const clients: Client[] = [];
  let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
  try {
    const artifact = new ArtifactStore(db).saveArtifact({
      command: 'test', cwd: root, exitCode: 0, durationMs: 1, summaryText: 'shared artifact',
      lines: [{ stream: 'stdout', text: 'shared artifact line' }],
    });
    daemon = await start(options);
    await expect(start(options)).rejects.toThrow(/EADDRINUSE/);
    const unauthenticated = createConnection(daemon.address);
    unauthenticated.on('error', () => unauthenticated.destroy());
    const disconnected = new Promise((resolve) => unauthenticated.once('close', resolve));
    unauthenticated.resume();
    unauthenticated.write(Buffer.alloc(64));
    await disconnected;

    await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const client = new Client({ name: `agent-${index}`, version: '1.0.0' });
      clients.push(client);
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [cli, ...(index % 2 ? ['--daemon'] : []), '--root', root, '--db', dbPath],
        env: { CONTEXTPLANE_DAEMON: index % 2 ? '0' : '1' },
        stderr: 'inherit',
      });
      await client.connect(transport);
      if (index === 0) {
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names).not.toContain('run_compact');
        expect(names).not.toContain('edit_symbol');
      }
      const result = await client.callTool({ name: 'repo_map', arguments: { query: 'original' } });
      expect(result.isError).toBeFalsy();
      expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('original') })]);
      const fetched = await client.callTool({
        name: 'fetch_chunk',
        arguments: { artifact_id: artifact.id },
      });
      expect(fetched.isError).toBeFalsy();
      expect(fetched.content).toEqual([expect.objectContaining({ text: expect.stringContaining('shared artifact line') })]);
    }));

    const generation = store.getGeneration();
    writeFileSync(file, 'export function updated() {}');
    await expect.poll(() => store.findSymbolInFile('main.ts', 'updated'), { interval: 5 }).toBeDefined();
    expect(store.getGeneration()).toBe(generation + 1);
    expect(store.findSymbolInFile('main.ts', 'original')).toBeUndefined();
    const renamed = join(root, 'Main.ts');
    renameSync(file, renamed);
    await expect.poll(() => store.listFilePaths()).toEqual(['Main.ts']);
    const newFolder = join(root, 'new');
    mkdirSync(newFolder);
    renameSync(renamed, join(newFolder, 'moved.ts'));
    await expect.poll(() => store.listFilePaths()).toEqual(['new/moved.ts']);
    rmSync(newFolder, { recursive: true });
    await expect.poll(() => store.listFilePaths()).toEqual([]);

    await daemon.close();
    daemon = await start({ ...options, watch: false });
  } finally {
    await daemon?.close();
    await Promise.all(clients.map((client) => client.close()));
    db.close();
  }
}, 20_000);

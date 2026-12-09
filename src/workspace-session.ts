import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceIndex } from './ast/workspace-index.js';
import { ArtifactStore } from './store/artifacts.js';
import { getDefaultDbPath, openDatabase } from './store/db.js';
import { SymbolStore } from './store/symbols.js';
import { TelemetryStore } from './store/telemetry.js';

export interface WorkspaceOptions {
  rootDir?: string;
  dbPath?: string;
  indexTtlMs?: number;
  watch?: boolean;
  hybridSearch?: boolean;
}

interface WorkspaceContext {
  rootDir: string;
  db: DatabaseSync;
  artifactStore: ArtifactStore;
  symbolStore: SymbolStore;
  telemetryStore: TelemetryStore;
  index: WorkspaceIndex;
}

export interface WorkspaceSession {
  track<T>(run: () => Promise<T>): Promise<T>;
  listArtifactIds(): Set<string>;
  getWorkspace(root?: string): WorkspaceContext;
  getArtifactWorkspace(id: string): WorkspaceContext;
  readArtifact<T>(id: string, read: (store: ArtifactStore) => T): T | undefined;
  rememberArtifact(id: string, root: string): void;
}

function rethrowRejected(results: PromiseSettledResult<unknown>[]): void {
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }
}

/** Owns workspace connections and leases across the server's transport sessions. */
export function createWorkspaceSessions(options: WorkspaceOptions) {
  const defaultRoot = resolve(options.rootDir ?? process.cwd());
  const defaultDbPath = options.dbPath ?? getDefaultDbPath(defaultRoot);
  const indexTtlMs = options.indexTtlMs ?? 5_000;
  const hybrid = options.hybridSearch ?? ['1', 'true'].includes(process.env.CONTEXTPLANE_SEMANTIC ?? '');

  const db = openDatabase(defaultDbPath);
  const workspaces = new Map<string, WorkspaceContext>();
  const knownWorkspaces = new Map<string, { rootDir: string; dbPath: string }>();
  const artifactOwners = new Map<string, string>();
  const workspaceUsers = new Map<WorkspaceContext, number>();
  const sessions = new Set<() => Promise<void>>();
  let closing: Promise<void> | undefined;

  const createWorkspaceContext = (
    wsRoot: string,
    wsDb: DatabaseSync,
    wsDbPath: string,
  ): WorkspaceContext => {
    const wsArtifactStore = new ArtifactStore(wsDb);
    const wsSymbolStore = new SymbolStore(wsDb, hybrid);
    const wsTelemetryStore = new TelemetryStore(wsDb);
    try {
      wsTelemetryStore.setMeta('root_dir', wsRoot);
    } catch {
      // Ignore metadata write failure.
    }
    return {
      rootDir: wsRoot,
      db: wsDb,
      artifactStore: wsArtifactStore,
      symbolStore: wsSymbolStore,
      telemetryStore: wsTelemetryStore,
      index: new WorkspaceIndex(wsSymbolStore, wsRoot, indexTtlMs,
        options.watch && wsDbPath !== ':memory:' && !wsDbPath.startsWith('file::memory:')
          ? resolve(wsDbPath) : undefined),
    };
  };

  const toRootKey = (p: string) =>
    process.platform === 'win32' ? p.toLowerCase() : p;

  const defaultCtx = createWorkspaceContext(defaultRoot, db, defaultDbPath);
  workspaces.set(toRootKey(defaultRoot), defaultCtx);

  const getWorkspace = (requestedRoot?: string): WorkspaceContext => {
    const target = resolve(requestedRoot ?? defaultRoot);
    const key = toRootKey(target);
    const existing = workspaces.get(key);
    if (existing) return existing;

    const wsDbPath = getDefaultDbPath(target);
    const ctx = createWorkspaceContext(target, openDatabase(wsDbPath), wsDbPath);
    workspaces.set(key, ctx);
    knownWorkspaces.set(key, { rootDir: target, dbPath: wsDbPath });
    return ctx;
  };

  const readArtifactStore = <T>(key: string, dbPath: string, read: (store: ArtifactStore) => T): T | undefined => {
    const active = workspaces.get(key);
    if (active) return read(active.artifactStore);
    if (!existsSync(dbPath)) return;
    // Keep persisted artifacts discoverable without retaining a connection or starting a watcher.
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return read(new ArtifactStore(db));
    } finally {
      db.close();
    }
  };

  const listArtifactIds = (): Set<string> => {
    const ids = new Set(defaultCtx.artifactStore.listArtifactIds());
    for (const [key, { dbPath }] of knownWorkspaces) {
      const workspaceIds = readArtifactStore(key, dbPath, (store) => store.listArtifactIds());
      for (const id of workspaceIds ?? []) ids.add(id);
    }
    return ids;
  };

  const resolveArtifactRoot = (artifactId: string): string => {
    const root = artifactOwners.get(artifactId);
    if (root) return root;
    if (defaultCtx.artifactStore.getArtifactSize(artifactId)) return defaultRoot;
    for (const [key, { rootDir, dbPath }] of knownWorkspaces) {
      if (readArtifactStore(key, dbPath, (store) => store.getArtifactSize(artifactId))) {
        artifactOwners.set(artifactId, rootDir);
        return rootDir;
      }
    }
    return defaultRoot;
  };

  const openSession = () => {
    if (closing) throw new Error('ContextPlane server is closing.');
    const used = new Set<WorkspaceContext>();
    const pending = new Set<Promise<unknown>>();
    let releasing: Promise<void> | undefined;
    let sessionClosing: Promise<void> | undefined;

    const ensureOpen = () => {
      if (closing || sessionClosing || releasing) throw new Error('ContextPlane session is closing.');
    };
    const claim = (getContext: () => WorkspaceContext): WorkspaceContext => {
      ensureOpen();
      const ctx = getContext();
      if (ctx !== defaultCtx && !used.has(ctx)) {
        used.add(ctx);
        workspaceUsers.set(ctx, (workspaceUsers.get(ctx) ?? 0) + 1);
      }
      return ctx;
    };
    const track = async <T>(run: () => Promise<T>): Promise<T> => {
      ensureOpen();
      const request = run();
      pending.add(request);
      try {
        return await request;
      } finally {
        pending.delete(request);
      }
    };
    const workspace: WorkspaceSession = {
      track,
      listArtifactIds() {
        ensureOpen();
        return listArtifactIds();
      },
      getWorkspace: (root) => claim(() => getWorkspace(root)),
      getArtifactWorkspace: (id) => claim(() => getWorkspace(resolveArtifactRoot(id))),
      readArtifact(id, read) {
        ensureOpen();
        const key = toRootKey(resolveArtifactRoot(id));
        if (key === toRootKey(defaultRoot)) return read(defaultCtx.artifactStore);
        const known = knownWorkspaces.get(key);
        if (known) return readArtifactStore(key, known.dbPath, read);
      },
      rememberArtifact(id, root) {
        artifactOwners.set(id, root);
      },
    };
    let closeSession: (() => Promise<void>) | undefined;
    const release = () => releasing ??= (async () => {
      try {
        await Promise.allSettled(pending);
        const results = await Promise.allSettled([...used].map(async (ctx) => {
          const users = workspaceUsers.get(ctx)! - 1;
          if (users > 0) {
            workspaceUsers.set(ctx, users);
            return;
          }
          workspaceUsers.delete(ctx);
          workspaces.delete(toRootKey(ctx.rootDir));
          try {
            await ctx.index.close();
          } finally {
            ctx.db.close();
          }
        }));
        rethrowRejected(results);
      } finally {
        used.clear();
        if (closeSession) sessions.delete(closeSession);
      }
    })();
    const attach = (closeTransport: () => Promise<void>) => {
      closeSession = () => sessionClosing ??= (async () => {
        try {
          await closeTransport();
        } finally {
          await release();
        }
      })();
      sessions.add(closeSession);
      return closeSession;
    };
    return { workspace, attach, release };
  };

  const close = () => closing ??= Promise.resolve().then(async () => {
    const results = await Promise.allSettled([...sessions].map((closeSession) => closeSession()));
    try {
      await defaultCtx.index.close();
    } finally {
      workspaces.clear();
      knownWorkspaces.clear();
      artifactOwners.clear();
      db.close();
    }
    rethrowRejected(results);
  });
  return { defaultWorkspace: defaultCtx, openSession, close };
}

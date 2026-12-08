import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import {
  ErrorCode,
  McpError,
  type ServerNotification,
  type ServerRequest,
  type ToolAnnotations,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { WorkspaceIndex } from './ast/workspace-index.js';
import { ArtifactStore } from './store/artifacts.js';
import { getDefaultDbPath, openDatabase } from './store/db.js';
import { newSessionId } from './store/ledger.js';
import { SymbolStore } from './store/symbols.js';
import {
  type RecordToolEventInput,
  TelemetryStore,
} from './store/telemetry.js';
import { editSymbol } from './tools/edit-symbol.js';
import { fetchChunk, formatFetchHeader } from './tools/fetch-chunk.js';
import { findReferences } from './tools/find-references.js';
import { readSymbolsWithRefresh } from './tools/read-symbol.js';
import { repoMap } from './tools/repo-map.js';
import { formatRunHeader, runCompact } from './tools/run-compact.js';
import { symbolOutline } from './tools/symbol-outline.js';

export interface GatekeeperServerOptions {
  rootDir?: string;
  dbPath?: string;
  indexTtlMs?: number;
  watch?: boolean;
  hybridSearch?: boolean;
  sessionId?: string;
}

export interface GatekeeperServerInstance {
  server: McpServer;
  db: DatabaseSync;
  artifactStore: ArtifactStore;
  symbolStore: SymbolStore;
  telemetryStore: TelemetryStore;
  createSession: (readOnly?: boolean) => McpServer;
  close: () => Promise<void>;
}

interface WorkspaceContext {
  rootDir: string;
  db: DatabaseSync;
  artifactStore: ArtifactStore;
  symbolStore: SymbolStore;
  telemetryStore: TelemetryStore;
  index: WorkspaceIndex;
}

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} satisfies ToolAnnotations;

const artifactMimeType = 'text/plain';

async function notify(signal: AbortSignal, send: () => Promise<void>): Promise<void> {
  if (signal.aborted) return;
  let onAbort: () => void = () => {};
  const aborted = new Promise<void>((resolve) => {
    onAbort = resolve;
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([send(), aborted]);
  } catch {
    // Optional notifications must not fail the tool.
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function reportProgress(
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  progress: number,
  message: string,
): Promise<void> | undefined {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return;
  return notify(extra.signal, () => extra.sendNotification({
    method: 'notifications/progress',
    params: { progressToken, progress, total: 2, message },
  }));
}

function safeFileChars(rootDir: string, relFile: string, fallback: number): number {
  try {
    const file = resolve(rootDir, relFile);
    return statSync(file).isFile() ? readFileSync(file, 'utf8').length : fallback;
  } catch {
    return fallback;
  }
}

function readPackageVersion(): string {
  for (const path of ['../../package.json', '../package.json']) {
    try {
      const pkg = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as
        { version?: unknown } | null;
      if (typeof pkg?.version === 'string' && pkg.version) return pkg.version;
    } catch {
      // Try the next package location if this one cannot be read or parsed.
    }
  }
  return '2.0.0';
}

/**
 * Creates the ContextPlane MCP server with low-schema-token tools
 * backed by SQLite FTS5 and incremental Tree-sitter WASM indexing.
 */
export function createGatekeeperServer(
  options: GatekeeperServerOptions = {},
): GatekeeperServerInstance {
  const defaultRoot = resolve(options.rootDir ?? process.cwd());
  const defaultDbPath = options.dbPath ?? getDefaultDbPath(defaultRoot);
  const indexTtlMs = options.indexTtlMs ?? 5_000;
  const hybrid = options.hybridSearch ?? ['1', 'true'].includes(process.env.CONTEXTPLANE_SEMANTIC ?? '');

  const db = openDatabase(defaultDbPath);
  const workspaces = new Map<string, WorkspaceContext>();
  const knownWorkspaces = new Map<string, { rootDir: string; dbPath: string }>();
  const artifactOwners = new Map<string, string>();
  const workspaceUsers = new Map<WorkspaceContext, number>();
  const sessions = new Map<McpServer, () => Promise<void>>();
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

  const resolveArtifactWorkspace = (artifactId: string): WorkspaceContext => {
    const root = artifactOwners.get(artifactId);
    if (root) return getWorkspace(root);
    if (defaultCtx.artifactStore.getArtifactSize(artifactId)) return defaultCtx;
    for (const [key, { rootDir, dbPath }] of knownWorkspaces) {
      if (readArtifactStore(key, dbPath, (store) => store.getArtifactSize(artifactId))) {
        artifactOwners.set(artifactId, rootDir);
        return getWorkspace(rootDir);
      }
    }
    return defaultCtx;
  };

  const createSession = (readOnly = false, primary = false): McpServer => {
    if (closing) throw new Error('ContextPlane server is closing.');
    const used = new Set<WorkspaceContext>();
    const pending = new Set<Promise<unknown>>();
    let releasing: Promise<void> | undefined;

    const ensureOpen = () => {
      if (closing || releasing) throw new Error('ContextPlane session is closing.');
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
    const session = registerSession({
      artifactOwners, track,
      listArtifactIds: () => {
        ensureOpen();
        return listArtifactIds();
      },
      getWorkspace: (root) => claim(() => getWorkspace(root)),
      resolveArtifactWorkspace: (id) => claim(() => resolveArtifactWorkspace(id)),
    }, readOnly, primary ? options.sessionId?.trim() || newSessionId() : randomUUID());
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
        for (const result of results) {
          if (result.status === 'rejected') throw result.reason;
        }
      } finally {
        used.clear();
        sessions.delete(session);
      }
    })();
    const closeTransport = session.close.bind(session);
    let sessionClosing: Promise<void> | undefined;
    const closeSession = () => sessionClosing ??= (async () => {
      try {
        await closeTransport();
      } finally {
        await release();
      }
    })();
    sessions.set(session, closeSession);
    session.close = primary ? close : closeSession;
    session.server.onclose = () => {
      // The daemon owns the default workspace across its secondary client sessions.
      void (primary ? close() : release()).catch((error) => session.server.onerror?.(error));
    };
    return session;
  };

  const close = () => closing ??= Promise.resolve().then(async () => {
    const results = await Promise.allSettled([...sessions.values()].map((closeSession) => closeSession()));
    try {
      await defaultCtx.index.close();
    } finally {
      workspaces.clear();
      knownWorkspaces.clear();
      artifactOwners.clear();
      db.close();
    }
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }
  });
  return {
    server: createSession(false, true),
    db,
    artifactStore: defaultCtx.artifactStore,
    symbolStore: defaultCtx.symbolStore,
    telemetryStore: defaultCtx.telemetryStore,
    createSession: (readOnly) => createSession(readOnly),
    close,
  };
}

// Keep safe-integer validation without repeating JavaScript's limit in each schema.
const toolInteger = (minimum: number) => z.number().int().min(minimum).meta({ maximum: undefined });

function registerSession({
  listArtifactIds, artifactOwners, getWorkspace, resolveArtifactWorkspace, track,
}: {
  listArtifactIds: () => Set<string>;
  artifactOwners: Map<string, string>;
  getWorkspace: (root?: string) => WorkspaceContext;
  resolveArtifactWorkspace: (artifactId: string) => WorkspaceContext;
  track: <T>(run: () => Promise<T>) => Promise<T>;
}, readOnly: boolean, sessionId: string): McpServer {
  const server = new McpServer({
    name: 'contextplane',
    version: readPackageVersion(),
  });
  const safeRecord = (telemetry: TelemetryStore, input: RecordToolEventInput): void => {
    try {
      telemetry.recordEvent({ ...input, sessionId });
    } catch {
      // Telemetry must never break tool execution.
    }
  };

  server.registerResource(
    'artifact',
    new ResourceTemplate('artifact://{id}', {
      list: () => {
        return { resources: [...listArtifactIds()].map((id) => ({ uri: `artifact://${id}`, name: id })) };
      },
    }),
    { mimeType: artifactMimeType, description: 'Stored command output.' },
    (uri, { id }) => {
      if (typeof id !== 'string' || uri.href !== `artifact://${id}`) {
        throw new McpError(ErrorCode.InvalidParams, `Invalid artifact URI: ${uri}`);
      }
      const { artifactStore } = resolveArtifactWorkspace(id);
      return artifactStore.readSnapshot(() => {
        const text = artifactStore.readTextPreview(id);
        if (text === undefined) {
          throw new McpError(ErrorCode.InvalidParams, `Artifact ${id} not found.`);
        }
        return { contents: [{ uri: uri.href, mimeType: artifactMimeType, text }] };
      });
    },
  );

  const commandTool = server.registerTool(
    'run_compact',
    {
      description: 'Run command, summarize output, return artifact_id.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        command: z.string(),
        cwd: z.string().optional(),
        timeout_ms: toolInteger(1).optional(),
        delta: z.boolean().optional(),
        query: z.string().optional(),
      },
    },
    ({ command, cwd, timeout_ms, delta, query }, extra) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(cwd);
      await reportProgress(extra, 1, 'Running command');
      const res = await runCompact(ws.artifactStore, {
        command,
        cwd: ws.rootDir,
        timeoutMs: timeout_ms,
        delta,
        query,
      });
      artifactOwners.set(res.artifact_id, ws.rootDir);
      await notify(extra.signal, () => server.server.sendResourceListChanged());
      const text = formatRunHeader(res) + res.summary;
      safeRecord(ws.telemetryStore, {
        tool: 'run_compact',
        target: res.rule,
        artifactId: res.artifact_id,
        baselineChars: ws.artifactStore.getArtifact(res.artifact_id)?.raw_chars ?? 0,
        returnedChars: text.length,
        durationMs: Date.now() - started,
      });
      await reportProgress(extra, 2, 'Output stored');
      return {
        content: [{ type: 'text', text }],
      };
    }),
  );
  if (readOnly) commandTool.remove();

  server.registerTool(
    'fetch_chunk',
    {
      description: 'Fetch artifact lines by query or range.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        artifact_id: z.string(),
        query: z.string().optional(),
        line_range: z.string().optional(),
        context_lines: toolInteger(0).optional(),
        max_lines: toolInteger(1).optional(),
        cursor: z.string().optional(),
      },
    },
    ({ artifact_id, query, line_range, context_lines, max_lines, cursor }) => {
      const started = Date.now();
      const ws = resolveArtifactWorkspace(artifact_id);
      const res = fetchChunk(ws.artifactStore, {
        artifact_id,
        query,
        line_range,
        context_lines,
        max_lines,
        cursor,
      });
      const text = formatFetchHeader(res) + res.content;
      safeRecord(ws.telemetryStore, {
        tool: 'fetch_chunk',
        target: res.mode,
        artifactId: artifact_id,
        baselineChars: 0,
        returnedChars: text.length,
        durationMs: Date.now() - started,
      });
      return {
        content: [{ type: 'text', text }],
      };
    },
  );

  server.registerTool(
    'repo_map',
    {
      description: 'Rank or search files and symbols.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        path: z.string().optional(),
        depth: toolInteger(0).optional(),
        limit: toolInteger(1).optional(),
        query: z.string().optional(),
        root: z.string().optional(),
        focus_files: z.array(z.string()).optional(),
      },
    },
    ({ path, depth, limit, query, root, focus_files }, extra) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(root);
      await reportProgress(extra, 1, 'Preparing repository index');
      await ws.index.ensureIndexed();
      const res = repoMap(ws.symbolStore, { path, depth, limit, query, focus_files, rootDir: ws.rootDir });
      safeRecord(ws.telemetryStore, {
        tool: 'repo_map',
        target: query ? `query:${query}` : (path ?? '.'),
        baselineChars: res.content.length,
        returnedChars: res.content.length,
        durationMs: Date.now() - started,
      });
      await reportProgress(extra, 2, 'Repository map ready');
      return { content: [{ type: 'text', text: res.content }] };
    }),
  );

  server.registerTool(
    'symbol_outline',
    {
      description: 'List file symbols and signatures.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        file: z.string(),
        root: z.string().optional(),
        limit: toolInteger(1).optional(),
        query: z.string().optional(),
      },
    },
    ({ file, root, limit, query }) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(root);
      await ws.index.ensureIndexed();
      const res = ws.symbolStore.readSnapshot(() => symbolOutline(ws.symbolStore, { file, limit, query }));
      safeRecord(ws.telemetryStore, {
        tool: 'symbol_outline',
        target: res.file,
        baselineChars: safeFileChars(ws.rootDir, res.file, res.content.length),
        returnedChars: res.content.length,
        durationMs: Date.now() - started,
      });
      return { content: [{ type: 'text', text: res.content }] };
    }),
  );

  server.registerTool(
    'read_symbol',
    {
      description: 'Read symbol bodies and hashes.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        file: z.string(),
        symbol: z.string().optional(),
        symbols: z.array(z.string()).min(1).optional(),
        include_deps: z.boolean().optional(),
        cursor: z.string().optional(),
        root: z.string().optional(),
      },
    },
    ({ file, symbol, symbols, include_deps, cursor, root }) => track(async () => {
      const started = Date.now();
      const targets = symbols?.length ? symbols : symbol ? [symbol] : [];
      if (targets.length === 0) {
        throw new Error('Provide "symbol" or "symbols".');
      }
      const ws = getWorkspace(root);
      await ws.index.ensureIndexed();
      const res = await readSymbolsWithRefresh(ws.symbolStore, {
        rootDir: ws.rootDir,
        file,
        symbols: targets,
        includeDeps: include_deps,
        cursor,
      }, (target) => ws.index.refreshFile(target));
      const { text } = res;
      safeRecord(ws.telemetryStore, {
        tool: 'read_symbol',
        target: `${res.file}:${targets.join(',')}`,
        baselineChars: safeFileChars(ws.rootDir, res.file, text.length),
        returnedChars: text.length,
        durationMs: Date.now() - started,
      });
      return {
        content: [{ type: 'text', text }],
      };
    }),
  );

  if (!readOnly) server.registerTool(
    'edit_symbol',
    {
      description: 'Replace an AST declaration using its read_symbol hash.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        file: z.string(),
        symbol: z.string(),
        expected_hash: z.string(),
        replacement: z.string(),
        root: z.string().optional(),
      },
    },
    ({ file, symbol, expected_hash, replacement, root }) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(root);
      await ws.index.ensureIndexed();
      await editSymbol(ws.symbolStore, {
        rootDir: ws.rootDir, file, symbol, expectedHash: expected_hash, replacement,
      }, (target) => ws.index.refreshFile(target));
      const text = `Edited ${file}: ${symbol}`;
      safeRecord(ws.telemetryStore, {
        tool: 'edit_symbol',
        target: `${file}#${symbol}`,
        baselineChars: text.length,
        returnedChars: text.length,
        durationMs: Date.now() - started,
      });
      return { content: [{ type: 'text', text }] };
    }),
  );

  server.registerTool(
    'find_references',
    {
      description: 'Find call and type references, optionally scoped by declaration file.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        symbol: z.string(),
        file: z.string().optional(),
        limit: toolInteger(1).optional(),
        root: z.string().optional(),
      },
    },
    ({ symbol, file, limit, root }) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(root);
      await ws.index.ensureIndexed();
      const res = findReferences(ws.symbolStore, { symbol, file, limit });
      safeRecord(ws.telemetryStore, {
        tool: 'find_references',
        target: symbol,
        baselineChars: res.content.length,
        returnedChars: res.content.length,
        durationMs: Date.now() - started,
      });
      return { content: [{ type: 'text', text: res.content }] };
    }),
  );

  return server;
}

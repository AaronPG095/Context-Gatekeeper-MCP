import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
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
import { SymbolStore } from './store/symbols.js';
import {
  type RecordToolEventInput,
  TelemetryStore,
} from './store/telemetry.js';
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

function reportProgress(
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  progress: number,
  message: string,
): Promise<void> | undefined {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined || extra.signal.aborted) return;
  return extra.sendNotification({
    method: 'notifications/progress',
    params: { progressToken, progress, total: 2, message },
  }).catch(() => {
    // Transport failures in optional progress updates must not fail the tool.
  });
}

function safeRecord(telemetry: TelemetryStore, input: RecordToolEventInput): void {
  try {
    telemetry.recordEvent(input);
  } catch {
    // Telemetry must never break tool execution.
  }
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
  return '1.5.0';
}

/**
 * Creates the ContextPlane MCP server with 6 low-schema-token tools
 * backed by SQLite FTS5 and incremental Tree-sitter WASM indexing.
 */
export function createGatekeeperServer(
  options: GatekeeperServerOptions = {},
): GatekeeperServerInstance {
  const defaultRoot = resolve(options.rootDir ?? process.cwd());
  const defaultDbPath = options.dbPath ?? getDefaultDbPath(defaultRoot);
  const indexTtlMs = options.indexTtlMs ?? 5_000;

  const db = openDatabase(defaultDbPath);
  const workspaces = new Map<string, WorkspaceContext>();
  const artifactOwners = new Map<string, WorkspaceContext>();

  const createWorkspaceContext = (
    wsRoot: string,
    wsDb: DatabaseSync,
    wsDbPath: string,
  ): WorkspaceContext => {
    const wsArtifactStore = new ArtifactStore(wsDb);
    const wsSymbolStore = new SymbolStore(wsDb);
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
    return ctx;
  };

  const resolveArtifactWorkspace = (artifactId: string): WorkspaceContext => {
    const tracked = artifactOwners.get(artifactId);
    if (tracked) return tracked;
    if (defaultCtx.artifactStore.getArtifact(artifactId)) return defaultCtx;
    for (const ctx of workspaces.values()) {
      if (ctx !== defaultCtx && ctx.artifactStore.getArtifact(artifactId)) {
        artifactOwners.set(artifactId, ctx);
        return ctx;
      }
    }
    return defaultCtx;
  };

  const createSession = (readOnly = false) => registerSession({
    workspaces, artifactOwners, getWorkspace, resolveArtifactWorkspace,
  }, readOnly);

  let closing: Promise<void> | undefined;
  return {
    server: createSession(),
    db,
    artifactStore: defaultCtx.artifactStore,
    symbolStore: defaultCtx.symbolStore,
    telemetryStore: defaultCtx.telemetryStore,
    createSession,
    close: () => closing ??= Promise.all([...workspaces.values()].map((ctx) => {
      ctx.db.close();
      return ctx.index.close();
    })).then(() => undefined),
  };
}

function registerSession({
  workspaces, artifactOwners, getWorkspace, resolveArtifactWorkspace,
}: {
  workspaces: Map<string, WorkspaceContext>;
  artifactOwners: Map<string, WorkspaceContext>;
  getWorkspace: (root?: string) => WorkspaceContext;
  resolveArtifactWorkspace: (artifactId: string) => WorkspaceContext;
}, readOnly: boolean): McpServer {
  const server = new McpServer({
    name: 'contextplane',
    version: readPackageVersion(),
  });

  server.registerResource(
    'artifact',
    new ResourceTemplate('artifact://{id}', {
      list: () => {
        const ids = new Set([...workspaces.values()].flatMap((ws) => ws.artifactStore.listArtifactIds()));
        return { resources: [...ids].map((id) => ({ uri: `artifact://${id}`, name: id })) };
      },
    }),
    { mimeType: artifactMimeType, description: 'Stored command output.' },
    (uri, { id }) => {
      if (typeof id !== 'string' || uri.href !== `artifact://${id}`) {
        throw new McpError(ErrorCode.InvalidParams, `Invalid artifact URI: ${uri}`);
      }
      const { artifactStore } = resolveArtifactWorkspace(id);
      return artifactStore.readSnapshot(() => {
        const artifact = artifactStore.getArtifact(id);
        if (!artifact) {
          throw new McpError(ErrorCode.InvalidParams, `Artifact ${id} not found.`);
        }
        const lines: string[] = [];
        for (const { text } of artifactStore.iterateLineRange(id, 1, artifact.raw_lines)) {
          lines.push(text + '\n');
        }
        return { contents: [{ uri: uri.href, mimeType: artifactMimeType, text: lines.join('') }] };
      });
    },
  );

  const commandTool = server.registerTool(
    'run_compact',
    {
      description: 'Run a command and return a summary + artifact_id.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        command: z.string(),
        cwd: z.string().optional(),
        timeout_ms: z.number().int().positive().optional(),
        delta: z.boolean().optional(),
        query: z.string().optional(),
      },
    },
    async ({ command, cwd, timeout_ms, delta, query }, extra) => {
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
      artifactOwners.set(res.artifact_id, ws);
      await server.server.sendResourceListChanged().catch(() => {
        // The artifact is already persisted if the client disconnects.
      });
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
    },
  );
  if (readOnly) commandTool.remove();

  server.registerTool(
    'fetch_chunk',
    {
      description: 'Fetch artifact lines by query or line_range (e.g. "10-40").',
      annotations: readOnlyAnnotations,
      inputSchema: {
        artifact_id: z.string(),
        query: z.string().optional(),
        line_range: z.string().optional(),
        context_lines: z.number().int().min(0).optional(),
        max_lines: z.number().int().positive().optional(),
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
      description: 'Rank files and symbols by relevance, or search by query.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        path: z.string().optional(),
        depth: z.number().int().min(0).optional(),
        limit: z.number().int().positive().optional(),
        query: z.string().optional(),
        root: z.string().optional(),
        focus_files: z.array(z.string()).optional(),
      },
    },
    async ({ path, depth, limit, query, root, focus_files }, extra) => {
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
    },
  );

  server.registerTool(
    'symbol_outline',
    {
      description: 'List file symbols, signatures, and line ranges.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        file: z.string(),
        root: z.string().optional(),
        limit: z.number().int().positive().optional(),
        query: z.string().optional(),
      },
    },
    async ({ file, root, limit, query }) => {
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
    },
  );

  server.registerTool(
    'read_symbol',
    {
      description: 'Read symbol bodies (Name or Parent.Name). Continue with the same arguments plus cursor.',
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
    async ({ file, symbol, symbols, include_deps, cursor, root }) => {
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
    },
  );

  server.registerTool(
    'find_references',
    {
      description: 'Find call and type references. Pass the declaration file for scoped matches.',
      annotations: readOnlyAnnotations,
      inputSchema: {
        symbol: z.string(),
        file: z.string().optional(),
        limit: z.number().int().positive().optional(),
        root: z.string().optional(),
      },
    },
    async ({ symbol, file, limit, root }) => {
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
    },
  );

  return server;
}

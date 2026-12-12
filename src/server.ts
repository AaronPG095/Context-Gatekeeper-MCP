import { randomUUID } from 'node:crypto';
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
import type { ArtifactStore } from './store/artifacts.js';
import { newSessionId } from './store/ledger.js';
import type { SymbolStore } from './store/symbols.js';
import type { RecordToolEventInput, TelemetryStore } from './store/telemetry.js';
import { editSymbol, editSymbols } from './tools/edit-symbol.js';
import { findReferences } from './tools/find-references.js';
import { readSymbolsWithRefresh } from './tools/read-symbol.js';
import { repoMap } from './tools/repo-map.js';
import { measuredFetchChunk, measuredRunCompact, recordToolEvent } from './tools/measured-artifacts.js';
import { symbolOutline } from './tools/symbol-outline.js';
import { runVerifier } from './tools/verify-command.js';
import { createWorkspaceSessions, type WorkspaceOptions, type WorkspaceSession } from './workspace-session.js';

export interface GatekeeperServerOptions extends WorkspaceOptions {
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

const readOnlyAnnotations = {
  readOnlyHint: true,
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
  return '2.2.0';
}

/**
 * Creates the ContextPlane MCP server with low-schema-token tools
 * backed by SQLite FTS5 and incremental Tree-sitter WASM indexing.
 */
export function createGatekeeperServer(
  options: GatekeeperServerOptions = {},
): GatekeeperServerInstance {
  const { defaultWorkspace, openSession, close } = createWorkspaceSessions(options);

  const createSession = (readOnly = false, primary = false): McpServer => {
    const { workspace, attach, release } = openSession();
    const id = primary ? options.sessionId?.trim() || newSessionId() : randomUUID();
    const session = registerSession(workspace, readOnly, id);
    const closeSession = attach(session.close.bind(session));
    session.close = primary ? close : closeSession;
    session.server.onclose = () => {
      void (primary ? close() : release()).catch((error) => session.server.onerror?.(error));
    };
    return session;
  };

  return {
    server: createSession(false, true),
    db: defaultWorkspace.db,
    artifactStore: defaultWorkspace.artifactStore,
    symbolStore: defaultWorkspace.symbolStore,
    telemetryStore: defaultWorkspace.telemetryStore,
    createSession: (readOnly) => createSession(readOnly),
    close,
  };
}

// Keep safe-integer validation without repeating JavaScript's limit in each schema.
const toolInteger = (minimum: number) => z.number().int().min(minimum).meta({ maximum: undefined });
const mcpInput = <T extends z.ZodRawShape>(shape: T) => z.object(shape).meta({ $schema: undefined });

function registerSession({
  listArtifactIds, readArtifact, rememberArtifact, getWorkspace, getArtifactWorkspace, track,
}: WorkspaceSession, readOnly: boolean, sessionId: string): McpServer {
  const server = new McpServer({
    name: 'contextplane',
    version: readPackageVersion(),
  });
  const safeRecord = (telemetry: TelemetryStore, input: RecordToolEventInput): void =>
    recordToolEvent(telemetry, sessionId, input);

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
      const text = readArtifact(id, (store) => store.readSnapshot(() => store.readTextPreview(id)));
      if (text === undefined) {
        throw new McpError(ErrorCode.InvalidParams, `Artifact ${id} not found.`);
      }
      return { contents: [{ uri: uri.href, mimeType: artifactMimeType, text }] };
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
      inputSchema: mcpInput({
        command: z.string(),
        cwd: z.string().optional(),
        timeout_ms: toolInteger(1).optional(),
        delta: z.boolean().optional(),
        query: z.string().optional(),
      }),
    },
    ({ command, cwd, timeout_ms, delta, query }, extra) => track(async () => {
      const ws = getWorkspace(cwd);
      await reportProgress(extra, 1, 'Running command');
      const { result, text } = await measuredRunCompact({ ...ws, sessionId }, {
        command,
        cwd: ws.rootDir,
        timeoutMs: timeout_ms,
        delta,
        query,
      }, 'mcp');
      rememberArtifact(result.artifact_id, ws.rootDir);
      await notify(extra.signal, () => server.server.sendResourceListChanged());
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
      inputSchema: mcpInput({
        artifact_id: z.string(),
        query: z.string().optional(),
        line_range: z.string().optional(),
        context_lines: toolInteger(0).optional(),
        max_lines: toolInteger(1).optional(),
        cursor: z.string().optional(),
      }),
    },
    ({ artifact_id, query, line_range, context_lines, max_lines, cursor }) => {
      const ws = getArtifactWorkspace(artifact_id);
      const text = measuredFetchChunk({ ...ws, sessionId }, {
        artifact_id,
        query,
        line_range,
        context_lines,
        max_lines,
        cursor,
      }, 'mcp');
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
      inputSchema: mcpInput({
        path: z.string().optional(),
        depth: toolInteger(0).optional(),
        limit: toolInteger(1).optional(),
        query: z.string().optional(),
        root: z.string().optional(),
        focus_files: z.array(z.string()).optional(),
      }),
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
      inputSchema: mcpInput({
        file: z.string(),
        root: z.string().optional(),
        limit: toolInteger(1).optional(),
        query: z.string().optional(),
      }),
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
      inputSchema: mcpInput({
        file: z.string(),
        symbol: z.string().optional(),
        symbols: z.array(z.string()).min(1).optional(),
        include_deps: z.boolean().optional(),
        cursor: z.string().optional(),
        root: z.string().optional(),
      }),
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
      inputSchema: mcpInput({
        file: z.string(),
        symbol: z.string(),
        expected_hash: z.string(),
        replacement: z.string(),
        root: z.string().optional(),
      }),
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

  if (!readOnly) server.registerTool(
    'edit_symbols',
    {
      description: 'Replace AST declarations using read_symbol hashes; optionally verify and roll back on failure.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: mcpInput({
        edits: z.array(z.object({
          file: z.string(),
          symbol: z.string(),
          expected_hash: z.string(),
          replacement: z.string(),
        })).min(1),
        verify_command: z.string().optional(),
        root: z.string().optional(),
      }),
    },
    ({ edits, verify_command, root }) => track(async () => {
      const started = Date.now();
      const ws = getWorkspace(root);
      await ws.index.ensureIndexed();
      await editSymbols(ws.symbolStore, edits.map(({ expected_hash, ...edit }) => ({
        ...edit, rootDir: ws.rootDir, expectedHash: expected_hash,
      })), verify_command === undefined
        ? undefined
        : () => runVerifier(verify_command, ws.rootDir));
      const text = `Edited ${edits.length} symbol${edits.length === 1 ? '' : 's'}${verify_command ? ' and verified' : ''}.`;
      safeRecord(ws.telemetryStore, {
        tool: 'edit_symbols',
        target: edits.map(({ file, symbol }) => `${file}#${symbol}`).join(','),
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
      inputSchema: mcpInput({
        symbol: z.string(),
        file: z.string().optional(),
        limit: toolInteger(1).optional(),
        root: z.string().optional(),
      }),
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

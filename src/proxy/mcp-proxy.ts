import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ErrorCode, ListToolsResultSchema, type JSONRPCMessage, type RequestId, type Result,
} from '@modelcontextprotocol/sdk/types.js';
import { ArtifactStore } from '../store/artifacts.js';
import { getDefaultDbPath, openDatabase } from '../store/db.js';
import { fetchChunk, formatFetchHeader } from '../tools/fetch-chunk.js';
import { RESPONSE_CHAR_BUDGET, safeFragmentEnd } from '../tools/response-budget.js';
import { FETCH_TOOL_NAME, fetchArguments, fetchTool, gatewayTool, upstreamCallParams } from './tool-schemas.js';

interface ProxyOptions {
  command: string;
  args: string[];
  rootDir: string;
  dbPath?: string;
  shrinkSchemas?: boolean;
}

type PendingToolRequest =
  | { method: 'tools/list'; firstPage: boolean }
  | { method: 'tools/call'; name: string; startedAt: number };

const MAX_ARTIFACTS = 200;

function textResult(text: string): Result {
  return { content: [{ type: 'text', text }] };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runMcpProxy(options: ProxyOptions): Promise<void> {
  const { command, args, rootDir, dbPath, shrinkSchemas = false } = options;
  const db = openDatabase(dbPath ?? getDefaultDbPath(rootDir));
  const store = new ArtifactStore(db);
  const upstream = new StdioClientTransport({
    command, args, cwd: rootDir, env: Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ),
  });
  const downstream = new StdioServerTransport();
  const pending = new Map<RequestId, PendingToolRequest>();
  const ownedArtifacts = new Set<string>();
  let stopping = false;
  let failure: Error | undefined;
  let signalStopped!: () => void;
  const stopped = new Promise<void>((resolve) => { signalStopped = resolve; });

  const stop = (): void => {
    stopping = true;
    signalStopped();
  };
  const fail = (error: Error): void => {
    if (stopping) return;
    failure = error;
    stop();
  };
  const send = (transport: StdioClientTransport | StdioServerTransport, message: JSONRPCMessage): void => {
    if (!stopping) void transport.send(message).catch(fail);
  };

  const spill = (result: Result, request: Extract<PendingToolRequest, { method: 'tools/call' }>): Result => {
    if (!Array.isArray(result.content) && result.structuredContent === undefined) return result;
    const size = JSON.stringify(result).length;
    if (size <= RESPONSE_CHAR_BUDGET) return result;

    const body = JSON.stringify(result, null, 2);
    const summary = `Upstream tool ${request.name} returned ${size} characters. Full MCP result stored as JSON.`;
    const artifact = store.saveArtifact({
      command: `mcp tools/call ${request.name}`,
      cwd: rootDir,
      exitCode: result.isError === true ? 1 : 0,
      durationMs: Date.now() - request.startedAt,
      lines: body.split('\n').map((text) => ({ text, stream: 'stdout' })),
      summaryText: summary,
      rule: 'mcp-proxy',
      maxArtifacts: MAX_ARTIFACTS,
    });
    ownedArtifacts.add(artifact.id);
    if (ownedArtifacts.size > MAX_ARTIFACTS) ownedArtifacts.delete(ownedArtifacts.values().next().value!);

    const uri = `artifact://${artifact.id}`;
    const preview = body.slice(0, safeFragmentEnd(body, 400));
    return {
      ...textResult(`${summary}\n${uri}\nCall fetch_chunk with artifact_id="${artifact.id}".\n\n${preview}…`),
      structuredContent: { artifact_id: artifact.id, uri },
      ...(result.isError === undefined ? {} : { isError: result.isError }),
    };
  };

  downstream.onmessage = (message) => {
    if (stopping) return;
    if ('method' in message && 'id' in message) {
      if (message.method === 'tools/list') {
        pending.set(message.id, { method: 'tools/list', firstPage: message.params?.cursor === undefined });
      } else if (message.method === 'tools/call') {
        const call = upstreamCallParams(message.params);
        if (call?.name === FETCH_TOOL_NAME) {
          try {
            const input = fetchArguments.parse(call.arguments);
            if (!ownedArtifacts.has(input.artifact_id)) throw new Error('Artifact not found in this gateway session.');
            if (input.line_range === undefined && !input.query?.trim()) {
              input.line_range = [1, Number.MAX_SAFE_INTEGER];
            }
            const result = fetchChunk(store, input);
            send(downstream, { jsonrpc: '2.0', id: message.id, result: textResult(formatFetchHeader(result) + result.content) });
          } catch (error) {
            send(downstream, {
              jsonrpc: '2.0', id: message.id, error: { code: ErrorCode.InvalidParams, message: errorText(error) },
            });
          }
          return;
        }
        if (call) {
          pending.set(message.id, { method: 'tools/call', name: call.upstreamName, startedAt: Date.now() });
          if (call.name !== call.upstreamName) {
            message = { ...message, params: { ...message.params, name: call.upstreamName } };
          }
        }
      }
    } else if ('method' in message && message.method === 'notifications/cancelled') {
      const id = message.params?.requestId;
      if (typeof id === 'string' || typeof id === 'number') pending.delete(id);
    }
    send(upstream, message);
  };

  upstream.onmessage = (message) => {
    if (stopping) return;
    if (!('method' in message) && message.id !== undefined) {
      const request = pending.get(message.id);
      pending.delete(message.id);
      if (request && 'result' in message) {
        try {
          if (request.method === 'tools/list') {
            const list = ListToolsResultSchema.safeParse(message.result);
            if (list.success) {
              const tools = list.data.tools.map((tool) => gatewayTool(tool, shrinkSchemas));
              if (request.firstPage) tools.push(fetchTool);
              message = { ...message, result: { ...message.result, tools } };
            }
          } else {
            message = { ...message, result: spill(message.result, request) };
          }
        } catch (error) {
          message = {
            jsonrpc: '2.0', id: message.id, error: { code: ErrorCode.InternalError, message: errorText(error) },
          };
        }
      }
    }
    send(downstream, message);
  };

  upstream.onerror = downstream.onerror = fail;
  upstream.onclose = () => fail(new Error('Upstream MCP server disconnected.'));
  downstream.onclose = stop;
  process.stdin.once('end', stop);
  process.stdin.once('close', stop);
  process.stdout.once('error', fail);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await upstream.start();
    if (!stopping) await downstream.start();
    if (process.stdin.readableEnded || process.stdin.destroyed) stop();
    await stopped;
    if (failure) throw failure;
  } finally {
    stop();
    try {
      await Promise.all([downstream.close(), upstream.close()]);
    } finally {
      process.stdin.off('end', stop);
      process.stdin.off('close', stop);
      process.stdout.off('error', fail);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      db.close();
    }
  }
}

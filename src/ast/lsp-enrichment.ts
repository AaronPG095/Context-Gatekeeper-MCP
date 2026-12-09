import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeRelPath, type DefinitionTarget, type SymbolStore } from '../store/symbols.js';
import { sha256 } from './symbol-span.js';

const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_REQUESTS = 256;
const SESSION_MS = 5000;

interface Response {
  id?: number | string | null;
  method?: string;
  result?: unknown;
  error?: { message?: string };
}

class LspConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = Buffer.alloc(0);
  private nextId = 0;
  private failed?: Error;
  private pending?: { id: number; resolve: (value: unknown) => void; reject: (error: Error) => void };
  private readonly timeout: NodeJS.Timeout;

  constructor(command: string[], cwd: string) {
    this.child = spawn(command[0], command.slice(1), { cwd, windowsHide: true });
    this.child.stderr.resume();
    this.child.stdin.on('error', (error) => this.stop(error));
    this.child.stdout.on('error', (error) => this.stop(error));
    this.child.on('error', (error) => this.stop(error));
    this.child.on('close', () => this.stop(new Error('Language server closed its stdio connection.')));
    this.child.stdout.on('data', (chunk: Buffer) => {
      try {
        this.receive(chunk);
      } catch (error) {
        this.stop(new Error('Invalid language server response.', { cause: error }));
      }
    });
    this.timeout = setTimeout(() => this.stop(new Error('Language server timed out.')), SESSION_MS);
  }

  private send(message: object): void {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    this.child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  request(method: string, params?: object | null): Promise<unknown> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending = { id, resolve, reject };
      this.send({ id, method, params });
    });
  }

  notify(method: string, params?: object): void {
    if (!this.failed) this.send({ method, params });
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length) {
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end > 8192 || (end < 0 && this.buffer.length > 8192)) throw new Error('Oversized LSP header.');
      if (end < 0) return;
      const header = this.buffer.toString('ascii', 0, end);
      const length = Number(/^Content-Length: *([0-9]+)\s*$/im.exec(header)?.[1]);
      if (!Number.isSafeInteger(length) || length < 1 || length > MAX_MESSAGE_BYTES) throw new Error('Invalid LSP length.');
      const start = end + 4;
      if (this.buffer.length < start + length) return;
      const message = JSON.parse(this.buffer.toString('utf8', start, start + length)) as Response;
      this.buffer = this.buffer.subarray(start + length);
      if (message.method && message.id != null) {
        this.send({ id: message.id, error: { code: -32601, message: 'Method not supported' } });
      } else if (this.pending && message.id === this.pending.id) {
        const request = this.pending;
        this.pending = undefined;
        if (message.error) request.reject(new Error(message.error.message ?? 'Language server request failed.'));
        else request.resolve(message.result);
      }
    }
  }

  stop(error = new Error('Language server session ended.')): void {
    if (this.failed) return;
    this.failed = error;
    clearTimeout(this.timeout);
    this.pending?.reject(error);
    this.pending = undefined;
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    this.child.stderr.destroy();
    this.child.kill('SIGKILL');
  }

  async close(): Promise<void> {
    if (this.failed) return;
    const timer = setTimeout(() => this.stop(), 250);
    try {
      await this.request('shutdown', null);
      this.notify('exit');
      // Flush exit before ending the input pipe. The timer bounds servers that stay alive.
      this.child.stdin.end();
    } catch {
      this.stop();
    }
    if (this.failed) clearTimeout(timer);
  }
}

type Position = { line: number; character: number };
type Location = { uri?: string; targetUri?: string; range?: { start?: Position };
  targetSelectionRange?: { start?: Position } };

function uniqueLocation(result: unknown): { uri: string; position: Position } | undefined {
  const locations = Array.isArray(result) ? result : [result];
  const unique = new Map<string, { uri: string; position: Position }>();
  for (const candidate of locations) {
    if (!candidate || typeof candidate !== 'object') return;
    const loc = candidate as Location;
    const uri = loc.targetUri ?? loc.uri;
    const position = (loc.targetSelectionRange ?? loc.range)?.start;
    if (typeof uri !== 'string' || !uri.startsWith('file:') || !position ||
        !Number.isSafeInteger(position.line) || position.line < 0 ||
        !Number.isSafeInteger(position.character) || position.character < 0) return;
    unique.set(JSON.stringify([uri, position.line, position.character]), { uri, position });
  }
  if (unique.size === 1) return unique.values().next().value;
}

function sourceOffset(text: string, { line, character }: Position): number | undefined {
  let start = 0;
  for (let row = 0; row < line; row++) {
    const newline = text.indexOf('\n', start);
    if (newline < 0) return;
    start = newline + 1;
  }
  const newline = text.indexOf('\n', start);
  if (start + character <= (newline < 0 ? text.length : newline)) return start + character;
}

export async function enrichWithLsp(store: SymbolStore, rootDir: string, command: string[]): Promise<{
  queried: number; resolved: number; warning?: string;
}> {
  const [generation, sites] = store.readSnapshot(() =>
    [store.getGeneration(), store.unresolvedDefinitionSites(MAX_REQUESTS)] as const);
  if (!sites.length) return { queried: 0, resolved: 0 };

  const root = realpathSync.native(rootDir);
  const rootUri = pathToFileURL(root).href;
  const opened = new Set<string>();
  const sources = new Map<string, { text: string; hash: string }>();
  const getSource = (path: string) => {
    const cached = sources.get(path);
    if (cached) return cached;
    const full = resolve(root, path);
    if (realpathSync.native(full) !== full) throw new Error('LSP source is a symlink.');
    const bytes = readFileSync(full);
    const source = { text: bytes.toString('utf8'), hash: sha256(bytes) };
    sources.set(path, source);
    return source;
  };
  const positions = new Map<number, DefinitionTarget>();
  let queried = 0;
  let warning: string | undefined;
  const lsp = new LspConnection(command, root);
  try {
    const init = await lsp.request('initialize', {
      processId: process.pid, rootUri, capabilities: { general: { positionEncodings: ['utf-16'] } },
    }) as { capabilities?: { positionEncoding?: string; definitionProvider?: unknown } } | null;
    lsp.notify('initialized', {});
    if (!init?.capabilities?.definitionProvider) return { queried, resolved: 0 };
    if (init.capabilities.positionEncoding && init.capabilities.positionEncoding !== 'utf-16') {
      return { queried, resolved: 0, warning: 'Language server did not select UTF-16 positions.' };
    }
    for (const site of sites) {
      let source;
      try {
        source = getSource(site.path);
      } catch {
        continue;
      }
      if (source.hash !== site.hash) continue;
      const uri = pathToFileURL(resolve(root, site.path)).href;
      if (!opened.has(uri)) {
        lsp.notify('textDocument/didOpen', {
          textDocument: { uri, languageId: ({ tsx: 'typescriptreact', jsx: 'javascriptreact' } as Record<string, string>)[site.lang]
            ?? site.lang, version: 1, text: source.text },
        });
        opened.add(uri);
      }
      queried++;
      const target = uniqueLocation(await lsp.request('textDocument/definition', {
        textDocument: { uri }, position: { line: site.line - 1, character: site.column - 1 },
      }));
      if (!target) continue;
      try {
        const local = relative(root, fileURLToPath(target.uri));
        if (!local || isAbsolute(local) || local === '..' || normalizeRelPath(local).startsWith('../')) continue;
        const path = normalizeRelPath(local);
        const indexed = store.getFileMeta(path);
        if (!indexed) continue;
        const definition = getSource(path);
        if (definition.hash !== indexed.sha256) continue;
        const offset = sourceOffset(definition.text.replace(/\r\n/g, '\n'), target.position);
        if (offset !== undefined) positions.set(site.id, { path, offset, hash: definition.hash });
      } catch {
        // A definition can refer to an unavailable document.
      }
    }
  } catch (error) {
    warning = error instanceof Error ? error.message : String(error);
  } finally {
    for (const uri of opened) lsp.notify('textDocument/didClose', { textDocument: { uri } });
    await lsp.close();
  }
  return { queried, resolved: store.commitSnapshot(generation, { definitions: positions }), warning };
}

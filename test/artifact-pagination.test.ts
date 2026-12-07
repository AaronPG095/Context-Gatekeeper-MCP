import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { fetchChunk, formatFetchHeader, type FetchChunkInput } from '../src/tools/fetch-chunk.js';
import { RESPONSE_CHAR_BUDGET } from '../src/tools/response-budget.js';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const tsx = new URL('../node_modules/tsx/dist/loader.mjs', import.meta.url).href;
const footer = /\n\.\.\. \(continue fetch_chunk with cursor="([^"]+)"\)$/;

function save(store: ArtifactStore, lines: string[], maxArtifacts?: number): string {
  return store.saveArtifact({
    command: 'fixture', cwd: '.', exitCode: 0, durationMs: 0, summaryText: '', maxArtifacts,
    lines: lines.map((text) => ({ stream: 'stdout', text })),
  }).id;
}

describe('artifact pagination', () => {
  let db: ReturnType<typeof openDatabase>;
  let store: ArtifactStore;

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new ArtifactStore(db);
  });
  afterEach(() => db.close());

  function collect(input: FetchChunkInput): string {
    let cursor: string | undefined;
    let body = '';
    const seen = new Set<string>();
    do {
      const page = fetchChunk(store, { ...input, cursor });
      expect((formatFetchHeader(page) + page.content).length).toBeLessThanOrEqual(RESPONSE_CHAR_BUDGET);
      expect(page.content).not.toMatch(/[\uD800-\uDBFF](?:\n\.\.\. |$)/u);
      body += page.content.replace(footer, '');
      cursor = page.continuation;
      if (cursor) {
        expect(seen.has(cursor)).toBe(false);
        seen.add(cursor);
      }
    } while (cursor);
    return body;
  }

  it('recovers head and range pages, including whitespace and oversized Unicode lines', () => {
    const lines = Array.from({ length: 60 }, (_, i) => i === 1 ? `  ${'🧪x'.repeat(5_000)}\0${'🧪x'.repeat(5_000)}  ` : `row ${i + 1}`);
    const artifact_id = save(store, lines);
    const formatted = lines.map((text, i) => ` L${i + 1}: ${text}`);
    expect(collect({ artifact_id, max_lines: 1 })).toBe(formatted.slice(0, 50).join('\n'));
    expect(collect({ artifact_id, line_range: '2..60', max_lines: 100 })).toBe(formatted.slice(1).join('\n'));
    expect(collect({ artifact_id, line_range: '59..900' })).toBe(formatted.slice(58).join('\n'));
    expect(collect({ artifact_id, line_range: '61..900' })).toBe('(no matching lines)');
  });

  it('returns exact matches ahead of overlapping context and rejects mismatched or evicted cursors', () => {
    const context = 'noise '.repeat(5_000);
    const match = 'needle ' + 'exact '.repeat(4_000);
    const artifact_id = save(store, [context, match, 'shared context', 'needle second match', 'tail']);
    const input = { artifact_id, query: 'needle', context_lines: 1 };
    const first = fetchChunk(store, input);
    expect(first.content).toMatch(/^\*L2: needle /);
    expect(first.continuation).toBeDefined();
    expect(collect(input)).toBe([
      `*L2: ${match}`, '*L4: needle second match', ` L1: ${context}`, ' L3: shared context', ' L5: tail',
    ].join('\n'));
    expect(() => fetchChunk(store, { ...input, query: 'noise', cursor: first.continuation })).toThrow(/cursor/i);
    expect(() => fetchChunk(store, { ...input, cursor: 'bad' })).toThrow(/cursor/i);
    const other = save(store, ['needle']);
    expect(() => fetchChunk(store, { ...input, artifact_id: other, cursor: first.continuation })).toThrow(/cursor/i);
    save(store, ['newest'], 1);
    expect(() => fetchChunk(store, { ...input, cursor: first.continuation })).toThrow(/evicted/i);
  });

  it('resumes run_compact evidence across MCP and CLI using the same persisted artifact', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-pagination-'));
    const args = ['--no-warnings', '--import', tsx, cli, '--root', dir, '--db', join(dir, 'fixture.db')];
    const transport = new StdioClientTransport({
      command: process.execPath, args, cwd: dir, env: process.env as Record<string, string>,
    });
    const client = new Client({ name: 'pagination-tests', version: '1' });
    const longLine = 'needle ' + '🧪 '.repeat(12_000) + '  end  ';
    writeFileSync(join(dir, 'emit.cjs'), `console.log(${JSON.stringify(longLine)}); console.log('needle second');`);

    async function call(name: string, args: Record<string, unknown>, error = false): Promise<string> {
      const reply = await client.callTool({ name, arguments: args });
      expect(Boolean(reply.isError)).toBe(error);
      const [{ text }] = reply.content as Array<{ text: string }>;
      expect(text.length).toBeLessThanOrEqual(RESPONSE_CHAR_BUDGET);
      return text;
    }

    try {
      await client.connect(transport);
      const query = 'needle';
      const first = await call('run_compact', { command: 'node emit.cjs', query });
      const artifact_id = first.match(/^artifact_id=(\S+)/)?.[1];
      expect(artifact_id).toBeDefined();
      let text = first.slice(first.indexOf('[matches query="needle"]\n') + '[matches query="needle"]\n'.length);
      let body = text.replace(footer, '');
      let cursor = text.match(footer)?.[1];
      expect(cursor, first.slice(0, 500)).toBeDefined();
      const cliPage = spawnSync(process.execPath, [...args, 'fetch', artifact_id!, '--query', query, '--cursor', cursor!], {
        encoding: 'utf8', cwd: dir, timeout: 10_000,
      });
      expect(cliPage.status, cliPage.stderr).toBe(0);
      expect(cliPage.stdout.length).toBeLessThanOrEqual(RESPONSE_CHAR_BUDGET);
      const mcpPage = await call('fetch_chunk', { artifact_id, query, cursor });
      expect(cliPage.stdout).toBe(mcpPage.slice(mcpPage.indexOf('\n') + 1) + '\n');
      while (cursor) {
        text = await call('fetch_chunk', { artifact_id, query, cursor });
        const page = text.slice(text.indexOf('\n') + 1);
        body += page.replace(footer, '');
        const next = page.match(footer)?.[1];
        expect(next).not.toBe(cursor);
        cursor = next;
      }
      expect(body).toBe(`*L1: ${longLine}\n*L2: needle second`);
      const persisted = openDatabase(join(dir, 'fixture.db'));
      try {
        save(new ArtifactStore(persisted), ['evicts previous artifact'], 1);
      } finally {
        persisted.close();
      }
      expect(await call('fetch_chunk', { artifact_id, query, cursor: first.match(footer)?.[1] }, true)).toMatch(/evicted/i);
    } finally {
      await transport.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 30_000);
});

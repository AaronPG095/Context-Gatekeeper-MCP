import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_FIXTURE,
  CAPTURE_FIXTURE_LINES,
  MIN_CAPTURE_RSS_REDUCTION_PCT,
  runCaptureBenchmark,
} from '../benchmarks/capture-bench.js';
import { CommandCapture, MAX_CAPTURE_LINES } from '../src/compress/capture.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { runCompact } from '../src/tools/run-compact.js';

describe('bounded command capture', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'cgk-large-test-'));
    for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, directory);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });

  function fixture(source: string) {
    const file = join(directory, 'emit.mjs');
    writeFileSync(file, source);
    return { command: 'node emit.mjs', argv: [process.execPath, file], cwd: directory };
  }

  function expectCleanStaging() {
    expect(readdirSync(directory).filter((entry) => entry.startsWith('cgk-capture-'))).toEqual([]);
  }

  it('ingests 64 MiB with normalized text, original streams, and indexed tail evidence', async () => {
    const db = openDatabase(join(directory, 'capture.db'));
    try {
      const store = new ArtifactStore(db);
      const result = await runCompact(store, { ...fixture(CAPTURE_FIXTURE), query: 'tailstderr' });
      expect(result).toMatchObject({ raw_lines: CAPTURE_FIXTURE_LINES, exit_code: 7 });
      expect(result.summary.length).toBeLessThan(9_000);
      expect(result.summary).toContain('error: split ☃ evidence');
      const diagnostic = store.searchLines(result.artifact_id, 'interior diagnostic', { contextLines: 0 });
      expect(diagnostic).toHaveLength(1);
      expect(result.summary).toContain(`L${diagnostic[0].line_no} [stderr]: failure: interior diagnostic`);
      expect(result.summary).toContain('tailstderr unique evidence');
      const head = [
        ...store.searchLines(result.artifact_id, 'head evidence', { contextLines: 0 }),
        ...store.searchLines(result.artifact_id, 'split evidence', { contextLines: 0 }),
      ];
      expect(head.map(({ stream, text }) => ({ stream, text }))).toEqual([
        { stream: 'stdout', text: 'head evidence' },
        { stream: 'stderr', text: 'error: split ☃ evidence' },
      ]);
      const tailStdout = store.searchLines(result.artifact_id, 'tailstdout unique evidence', { contextLines: 0 });
      const tailStderr = store.searchLines(result.artifact_id, 'tailstderr unique evidence', { contextLines: 0 });
      expect(tailStdout).toHaveLength(1);
      expect(tailStdout[0]).toMatchObject({ stream: 'stdout', text: 'tailstdout unique evidence' });
      expect(tailStderr).toHaveLength(1);
      expect(tailStderr[0]).toMatchObject({ stream: 'stderr', text: 'tailstderr unique evidence' });
      const evidence = [...head, ...tailStdout, ...tailStderr].map((line) => line.text + '\n').join('');
      expect(store.getArtifact(result.artifact_id)).toMatchObject({
        raw_bytes: 64 * 1024 * 1024 + Buffer.byteLength(evidence),
        raw_chars: 64 * 1024 * 1024 + evidence.length,
      });
      expect(db.prepare('SELECT line_no FROM artifact_lines_fts WHERE artifact_lines_fts MATCH ?')
        .get('tailstderr')).toEqual({ line_no: CAPTURE_FIXTURE_LINES });
      expect(result.summary).toContain(`*L${CAPTURE_FIXTURE_LINES}: tailstderr unique evidence`);
      expectCleanStaging();
    } finally {
      db.close();
    }
  }, 45_000);

  it('decodes UTF-8 across chunks independently for each stream', () => {
    const capture = new CommandCapture(true);
    const bytes = Buffer.from('☃\r\n');
    capture.push('stderr', bytes.subarray(0, 1));
    capture.push('stdout', Buffer.from('hello\n'));
    capture.push('stderr', bytes.subarray(1, 4));
    capture.push('stderr', bytes.subarray(4));
    capture.finish();
    expect(capture.lines).toEqual([
      { stream: 'stdout', text: 'hello' },
      { stream: 'stderr', text: '☃' },
    ]);
  });

  it('rolls back earlier batches and removes staging after an ingest failure', async () => {
    const db = openDatabase(join(directory, 'capture.db'));
    try {
      const store = new ArtifactStore(db);
      const old = store.saveArtifact({
        command: 'old', cwd: directory, exitCode: 0, durationMs: 0,
        lines: [{ stream: 'stdout', text: 'previous evidence' }], summaryText: '',
      });
      db.exec(`
        CREATE TRIGGER reject_ingest BEFORE INSERT ON artifact_lines
        WHEN new.line_no = 200
        BEGIN SELECT RAISE(ABORT, 'injected ingest failure'); END;
      `);
      const input = fixture("process.stdout.write('sample output\\n'.repeat(10_000));");
      await expect(runCompact(store, input)).rejects.toThrow('injected ingest failure');
      expect(store.getLatestArtifactForCommand(input.command, directory)).toBeUndefined();
      expect(db.prepare('SELECT COUNT(*) AS n FROM artifact_lines').get()).toEqual({ n: 1 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM artifact_lines_fts WHERE artifact_lines_fts MATCH ?')
        .get('sample')).toEqual({ n: 0 });
      expect(store.searchLines(old.id, 'previous')).toHaveLength(1);
      expectCleanStaging();
    } finally {
      db.close();
    }
  });

  it.each([
    ['single-line', "process.stdout.write('x'.repeat(1024 * 1024 + 1));", /1 MiB single-line capture limit on stdout/],
    ['combined bytes', `
      const block = 'x\\r'.repeat(32767) + 'x\\n';
      for (let i = 0; i <= 2048; i++) {
        await new Promise((ok) => (i % 2 ? process.stdout : process.stderr).write(block, ok));
      }
    `, /128 MiB capture limit/],
  ])('rejects a capture over the %s limit and cleans staged output', async (_label, source, error) => {
    const db = openDatabase(':memory:');
    try {
      const input = fixture("await new Promise((ok) => process.stdout.write('before limit\\n'.repeat(9000), ok));\n" + source);
      const store = new ArtifactStore(db);
      await expect(runCompact(store, input)).rejects.toThrow(error);
      expect(store.getLatestArtifactForCommand(input.command, directory)).toBeUndefined();
      expectCleanStaging();
    } finally {
      db.close();
    }
  }, 20_000);

  it('enforces the line-count limit on small records', () => {
    const capture = new CommandCapture(true);
    try {
      capture.push('stdout', Buffer.alloc(MAX_CAPTURE_LINES, 10));
      expect(capture.lineCount).toBe(MAX_CAPTURE_LINES);
      expect(() => capture.push('stderr', Buffer.from('\n'))).toThrow('1,000,000-line capture limit');
    } finally {
      capture.dispose();
    }
    expectCleanStaging();
  });

  it('keeps ordinary CLI and MCP summaries and command exit codes in parity', async () => {
    const input = fixture("process.stdout.write('ready\\n'); process.exitCode = 7;");
    const args = ['--no-warnings', '--import', 'tsx', resolve('src/cli.ts'), '--root', directory];
    const cli = spawnSync(process.execPath, [...args, '--db', join(directory, 'cli.db'), 'run', ...input.argv], {
      encoding: 'utf8', timeout: 15_000,
    });
    expect(cli.error).toBeUndefined();
    expect(cli.status).toBe(7);
    expect(cli.stdout).toMatch(/^artifact_id=art_[\da-f]+ exit=7 rule=generic\n/);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [...args, '--db', join(directory, 'mcp.db')],
      env: process.env as Record<string, string>,
    });
    const client = new Client({ name: 'capture-test', version: '1.0.0' });
    try {
      await client.connect(transport);
      const command = process.platform === 'win32' ? `${input.command}; exit $LASTEXITCODE` : input.command;
      const result = await client.callTool({ name: 'run_compact', arguments: { command } });
      const text = (result.content as Array<{ text: string }>)[0].text;
      expect(text).toMatch(/^artifact_id=art_[\da-f]+ exit=7 rule=generic lines=1->2\n/);
      expect(text.slice(text.indexOf('\n') + 1)).toBe('[generic] exit=7 raw_lines=1\nL1: ready');
      expect(cli.stdout.slice(cli.stdout.indexOf('\n') + 1)).toBe(text.slice(text.indexOf('\n') + 1) + '\n');
    } finally {
      await client.close();
    }
    expectCleanStaging();
  }, 25_000);

  it('reduces isolated peak Node RSS by at least 40% against buffering', async () => {
    const result = await runCaptureBenchmark();
    expect(result.reductionPct, JSON.stringify(result)).toBeGreaterThanOrEqual(MIN_CAPTURE_RSS_REDUCTION_PCT);
  }, 120_000);
});

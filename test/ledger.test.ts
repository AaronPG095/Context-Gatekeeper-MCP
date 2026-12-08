import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { readSessionLedger } from '../src/store/ledger.js';
import { TelemetryStore } from '../src/store/telemetry.js';

const cli = resolve('dist/src/cli.js');

it('aggregates an isolated session across caches and includes only retained, referenced artifacts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-ledger-'));
  try {
    const paths = ['first', 'second'].map((name) => join(dir, `${name}.db`));
    for (const [index, path] of paths.entries()) {
      const db = openDatabase(path);
      try {
        const telemetry = new TelemetryStore(db);
        telemetry.setMeta('root_dir', path);
        const artifact = new ArtifactStore(db).saveArtifact({
          command: 'sample', cwd: dir, exitCode: 0, durationMs: 1, lines: [], summaryText: '', rule: 'generic',
        });
        const event = { target: 'generic', baselineChars: 100, returnedChars: 20, durationMs: 1 };
        telemetry.recordEvent({ ...event, tool: 'run_compact', sessionId: 'target', artifactId: artifact.id, createdAt: 1 });
        telemetry.recordEvent({
          ...event, tool: 'fetch_chunk', sessionId: 'target', artifactId: artifact.id,
          baselineChars: 0, createdAt: 2,
        });
        telemetry.recordEvent({ ...event, tool: 'run_compact', sessionId: 'other', createdAt: 3 });
        telemetry.recordEvent({ ...event, tool: 'repo_map', createdAt: 4 });
        if (index === 0) db.prepare('DELETE FROM artifacts WHERE id = ?').run(artifact.id);
      } finally {
        db.close();
      }
    }
    const ledger = readSessionLedger(paths, 'target');
    expect(ledger.totals).toEqual({ calls: 4, baselineTokens: 50, returnedTokens: 20, savedTokens: 30 });
    expect(ledger.byTool).toMatchObject([
      { tool: 'fetch_chunk', calls: 2, savedTokens: -10 },
      { tool: 'run_compact', calls: 2, savedTokens: 40 },
    ]);
    expect(ledger.activeArtifacts).toMatchObject([{ rootDir: paths[1], calls: 2, lastUsedAt: 2 }]);
    expect(ledger.byRule).toEqual([{ rule: 'generic', ...ledger.totals }]);
    expect(readSessionLedger(paths).sessionId).toBe('other');
    expect(readSessionLedger(paths, 'unknown').totals.calls).toBe(0);

    const oldPath = join(dir, 'legacy.db');
    const legacy = openDatabase(oldPath);
    new TelemetryStore(legacy).recordEvent({
      tool: 'repo_map', target: '.', baselineChars: 20, returnedChars: 20, durationMs: 1,
    });
    legacy.exec('DROP INDEX idx_tool_events_session; ALTER TABLE tool_events DROP COLUMN session_id');
    legacy.close();
    expect(readSessionLedger([oldPath]).sessionId).toBeNull();
    const upgraded = openDatabase(oldPath);
    try {
      const telemetry = new TelemetryStore(upgraded);
      expect(telemetry.getSummary(oldPath).calls).toBe(1);
      telemetry.recordEvent({
        tool: 'repo_map', target: '.', baselineChars: 20, returnedChars: 20, durationMs: 1, sessionId: 'new',
      });
      expect(readSessionLedger([oldPath]).totals.calls).toBe(1);
      expect(telemetry.getSummary(oldPath).calls).toBe(2);
    } finally {
      upgraded.close();
    }
    const absent = join(dir, 'absent.db');
    expect(readSessionLedger([absent]).totals.calls).toBe(0);
    expect(existsSync(absent)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('exports real stdio MCP and CLI tool activity as a shared session in JSON and compact text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-ledger-cli-'));
  const db = join(dir, 'index.db');
  const env = { ...process.env, CONTEXTPLANE_SESSION_ID: 'test-session', CONTEXTPLANE_SEMANTIC: '1' } as Record<string, string>;
  const args = [cli, '--root', dir, '--db', db];
  const transport = new StdioClientTransport({ command: process.execPath, args, env });
  const client = new Client({ name: 'ledger-test', version: '1' });
  try {
    writeFileSync(join(dir, 'account.ts'), 'export function removeCredentials() {}\n');
    writeFileSync(join(dir, 'sample.cjs'), 'console.log("diagnostic".repeat(100));\n');
    await client.connect(transport);
    const map = await client.callTool({ name: 'repo_map', arguments: { query: 'delete credentials' } });
    expect(map.content).toMatchObject([{ text: expect.stringContaining('removeCredentials') }]);
    const run = await client.callTool({
      name: 'run_compact', arguments: { command: `"${process.execPath}" sample.cjs`, cwd: dir },
    });
    const artifactId = JSON.stringify(run.content).match(/artifact_id=(\w+)/)?.[1];
    expect(artifactId).toBeTruthy();
    const exec = (...command: string[]) => execFileSync(process.execPath, [...args, ...command], { env, encoding: 'utf8' });
    exec('fetch', artifactId!, '--range', '1..1');
    const json = JSON.parse(exec('ledger', '--json'));
    expect(json).toMatchObject({
      schemaVersion: 1,
      sessionId: 'test-session',
      tokenEstimate: 'utf16_chars_div_4',
      totals: { calls: 3 },
      byTool: [
        { tool: 'fetch_chunk', calls: 1 },
        { tool: 'repo_map', calls: 1 },
        { tool: 'run_compact', calls: 1 },
      ],
      activeArtifacts: [{ id: artifactId, rootDir: dir, calls: 2 }],
    });
    expect(exec('ledger', '--session', 'test-session')).toContain('Active artifacts: 1');
    expect(exec('ledger', '--session', 'test-session')).toContain('- Rule generic: 2 calls');
    expect(JSON.parse(exec('ledger', '--session', 'different', '--json')).totals.calls).toBe(0);
  } finally {
    await client.close();
    await transport.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import { createGatekeeperServer } from '../src/server.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { aggregateStats } from '../src/store/telemetry.js';

const execFileAsync = promisify(execFile);
const cliPath = resolve('src/cli.ts');

it.each([
  { name: 'ASCII', lines: Array.from({ length: 60 }, (_, i) => `row ${i} ${'x'.repeat(43)}`), inflated: false },
  { name: 'Unicode', lines: ['雪 😀', 'café'], inflated: true },
])('reconciles $name CLI and MCP responses across two repositories', async ({ lines, inflated }) => {
  const tmp = mkdtempSync(join(tmpdir(), 'cgk-telemetry-flow-'));
  const command = 'node emit.cjs';
  const rawChars = lines.reduce((sum, line) => sum + line.length + 1, 0);
  const rawBytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  const dbPaths: string[] = [];
  const runs: number[] = [];
  const fetches: number[] = [];
  try {
    for (const surface of ['cli', 'mcp']) {
      const root = join(tmp, surface);
      mkdirSync(root);
      writeFileSync(join(root, 'emit.cjs'), `process.stdout.write(${JSON.stringify(lines.join('\n'))});`);
      const dbPath = join(root, 'stats.db');
      dbPaths.push(dbPath);
      const instance = createGatekeeperServer({ rootDir: root, dbPath });
      const client = new Client({ name: 'telemetry-flow-test', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const cli = async (...args: string[]) => (await execFileAsync(process.execPath, [
        '--no-warnings', '--import', 'tsx', cliPath, '--root', root, '--db', dbPath, ...args,
      ])).stdout;
      const call = async (name: string, args: Record<string, string>) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBeFalsy();
        return (result.content as Array<{ text: string }>)[0].text;
      };

      try {
        await instance.server.connect(serverTransport);
        await client.connect(clientTransport);
        const run = surface === 'cli'
          ? await cli('run', command)
          : await call('run_compact', { command });
        const artifactId = run.match(/^artifact_id=(\S+)/)?.[1];
        expect(artifactId).toBeDefined();
        const artifact = artifactId!;
        expect(run).toContain(lines[0]);
        expect(instance.artifactStore.getArtifact(artifact)).toMatchObject({
          raw_chars: rawChars, raw_bytes: rawBytes,
        });
        expect(run.length > rawChars).toBe(inflated);
        runs.push(run.length);

        const first = await cli('fetch', artifact, '--range', '1-1');
        const second = await call('fetch_chunk', { artifact_id: artifact, line_range: '2-2' });
        expect(first).toContain(lines[0]);
        expect(second).toContain(lines[1]);
        fetches.push(first.length + second.length);

        const events = instance.db.prepare(`
          SELECT tool, baseline_chars, returned_chars, artifact_id, measurement
          FROM tool_events ORDER BY id
        `).all();
        expect(events).toEqual([
          { tool: 'run_compact', baseline_chars: rawChars, returned_chars: run.length, artifact_id: artifact, measurement: 'utf16_chars' },
          { tool: 'fetch_chunk', baseline_chars: 0, returned_chars: first.length, artifact_id: artifact, measurement: 'utf16_chars' },
          { tool: 'fetch_chunk', baseline_chars: 0, returned_chars: second.length, artifact_id: artifact, measurement: 'utf16_chars' },
        ]);
      } finally {
        await client.close();
        await instance.close();
      }

      // Telemetry and rule attribution survive artifact eviction.
      const db = openDatabase(dbPath);
      try {
        new ArtifactStore(db).saveArtifact({
          command: 'replacement', cwd: root, exitCode: 0, durationMs: 0,
          lines: [], summaryText: '', maxArtifacts: 1,
        });
        expect(db.prepare('SELECT command FROM artifacts').all()).toEqual([{ command: 'replacement' }]);
      } finally {
        db.close();
      }
    }

    const fleet = aggregateStats(dbPaths);
    const total = (calls: number, baselineChars: number, returnedChars: number) => ({
      calls, baselineChars, returnedChars,
      baselineTokens: baselineChars / 4,
      returnedTokens: returnedChars / 4,
      savedTokens: (baselineChars - returnedChars) / 4,
    });
    for (const [i, repo] of fleet.repos.entries()) {
      expect(repo).toMatchObject(total(3, rawChars, runs[i] + fetches[i]));
      expect(repo.byRule).toMatchObject([{ rule: 'generic', ...total(3, rawChars, runs[i] + fetches[i]) }]);
      expect(repo.genericCalls).toBe(1);
    }
    const runChars = runs[0] + runs[1];
    const fetchChars = fetches[0] + fetches[1];
    expect(fleet.byTool).toMatchObject([
      { tool: 'fetch_chunk', ...total(4, 0, fetchChars) },
      { tool: 'run_compact', ...total(2, rawChars * 2, runChars) },
    ]);
    expect(fleet.byRule).toMatchObject([{ rule: 'generic', ...total(6, rawChars * 2, runChars + fetchChars) }]);
    expect(fleet).toMatchObject(total(6, rawChars * 2, runChars + fetchChars));
    if (inflated) expect(fleet.savedPct).toBeLessThan(0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 20_000);

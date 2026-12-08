import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGatekeeperServer } from '../src/server.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { getCacheDir, getDefaultDbPath, openDatabase } from '../src/store/db.js';
import {
  TelemetryStore,
  aggregateStats,
  formatStatsReport,
  formatStatsSuggestions,
  pruneStaleCacheDbs,
} from '../src/store/telemetry.js';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('TelemetryStore and stats aggregation', () => {
  it('displays the top 10 inflated artifacts and counts the omitted rows', () => {
    const inflatedArtifacts = Array.from({ length: 12 }, (_, index) => ({
      id: `artifact-${index + 1}`, command: 'rg test', cwd: 'repo',
      raw_bytes: 10, summary_bytes: 30 - index, created_at: 0,
    }));
    const report = formatStatsSuggestions({ genericCommands: [], inflatedArtifacts, topHeavyCalls: [] });
    expect(report.match(/^  - artifact-/gm)).toHaveLength(10);
    expect(report).toContain('  - artifact-10 ');
    expect(report).not.toMatch(/artifact-1[12] /);
    expect(report).toContain('\n  - ... (+2 more)\n');
  });

  it('reports ranked suggestions across cached databases and honors days and JSON', async () => {
    const cacheDir = makeTempDir('cgk-suggestions-');
    const paths = ['a.db', 'b.db'].map((file) => join(cacheDir, file));
    const stale = Date.now() - 10 * 86_400_000;
    for (const [index, path] of paths.entries()) {
      const db = openDatabase(path);
      try {
        const artifacts = new ArtifactStore(db);
        const telemetry = new TelemetryStore(db);
        const save = (command: string, size: number, rule?: string) => artifacts.saveArtifact({
          command, cwd: cacheDir, exitCode: 0, durationMs: 1, rule,
          lines: [{ stream: 'stdout', text: 'x'.repeat(120) }],
          summaryText: 'x'.repeat(size),
        });

        save('custom shared', 90, 'generic');
        for (let rank = 0; rank < 3; rank++) {
          save(`custom ${index}-${rank}`, 160 - index - rank * 2, 'generic');
          telemetry.recordEvent({
            tool: 'fetch_chunk', target: `${index}-${rank}`,
            baselineChars: 2000, returnedChars: 1000 + index + rank * 2, durationMs: 1,
          });
        }
        save('rg legacy', 175);
        save('rg current', 500, 'search');
        const old = save('custom old', 999, 'generic');
        db.prepare('UPDATE artifacts SET created_at = ? WHERE id = ?').run(stale, old.id);
        telemetry.recordEvent({
          tool: 'read_symbol', target: 'old', baselineChars: 9000,
          returnedChars: 9000, durationMs: 1, createdAt: stale,
        });
      } finally {
        db.close();
      }
    }

    const cliPath = resolve('dist/src/cli.js');
    const options = { env: { ...process.env, CONTEXTPLANE_CACHE_DIR: cacheDir } };
    const { stdout } = await execFileAsync(
      process.execPath, [cliPath, 'stats', '--suggestions', '--days', '1', '--json'], options,
    );
    const suggestions = JSON.parse(stdout) as NonNullable<ReturnType<typeof aggregateStats>['suggestions']>;
    expect(suggestions.genericCommands).toEqual([
      { command: 'rg legacy', calls: 2, summary_bytes: 350 },
      { command: 'custom shared', calls: 2, summary_bytes: 180 },
      { command: 'custom 0-0', calls: 1, summary_bytes: 160 },
      { command: 'custom 1-0', calls: 1, summary_bytes: 159 },
      { command: 'custom 0-1', calls: 1, summary_bytes: 158 },
    ]);
    expect(suggestions.inflatedArtifacts).toHaveLength(10);
    expect(suggestions.inflatedArtifacts[0].command).toBe('rg current');
    expect(suggestions.inflatedArtifacts.every((row) => row.summary_bytes > row.raw_bytes)).toBe(true);
    expect(suggestions.topHeavyCalls.map((row) => row.returnedChars)).toEqual([1005, 1004, 1003, 1002, 1001]);

    const { stdout: report } = await execFileAsync(
      process.execPath, [cliPath, '--db', paths[0], 'stats', '--suggestions'], options,
    );
    expect(report).toContain('Top Generic Commands');
    expect(report).toContain('custom old | 999 bytes');
    expect(report).not.toContain('custom 1-0');
    expect(report).toContain('Inflated Artifacts');
    expect(report).toContain('Top Heavy Calls');

    const { stdout: filtered } = await execFileAsync(
      process.execPath,
      [cliPath, 'stats', '--suggestions', '--days', '1', '--rule', 'search', '--limit', '1', '--json'],
      options,
    );
    expect(JSON.parse(filtered)).toMatchObject({
      genericCommands: [],
      inflatedArtifacts: [{ command: 'rg current' }],
      topHeavyCalls: [],
    });

    const { stdout: limited } = await execFileAsync(
      process.execPath, [cliPath, 'stats', '--all', '--limit', '1', '--json'], options,
    );
    expect(JSON.parse(limited).repos).toHaveLength(1);
  });

  it('disambiguates worktree labels using distinct normalized Windows roots', () => {
    const dir = makeTempDir('cgk-worktrees-');
    const roots = [
      'C:\\main\\Repo',
      'c:/MAIN/./repo/',
      'C:\\worktrees\\feature\\Repo',
      'C:\\other\\feature\\Repo',
      'C:\\main\\Solo',
    ];
    const paths = roots.map((root, index) => {
      const dbPath = join(dir, `${index}.db`);
      const db = openDatabase(dbPath);
      try {
        const store = new TelemetryStore(db);
        store.setMeta('root_dir', root);
        store.recordEvent({
          tool: 'run_compact', target: 'generic',
          baselineChars: 50, returnedChars: 10 - index, durationMs: 1,
        });
      } finally {
        db.close();
      }
      return dbPath;
    });

    const duplicateRoot = aggregateStats(paths.slice(0, 2));
    expect(duplicateRoot.topHeavyCalls.map((row) => row.repo)).toEqual(['Repo', 'repo']);
    expect(formatStatsReport(duplicateRoot)).toContain('  - Repo:');

    const summary = aggregateStats(paths);
    expect(summary.topHeavyCalls.map((row) => row.repo)).toEqual([
      'Repo (main)', 'repo (MAIN)', 'Repo (C:\\worktrees\\feature)', 'Repo (C:\\other\\feature)', 'Solo',
    ]);
    const report = formatStatsReport(summary);
    expect(report).toContain('  - Repo (main):');
    expect(report).toContain('  - Repo (C:\\worktrees\\feature):');
    expect(report).toContain('  - Solo:');

    const limited = aggregateStats([paths[0], paths[2]], { limit: 1 });
    expect(limited.repos).toHaveLength(1);
    expect(formatStatsReport(limited)).toContain('2 active repos, 2 calls');
    expect(formatStatsReport(limited)).toContain('  - Repo (main):');
  });

  it('filters rule attribution before ranking heavy calls and caps suggestion sections', () => {
    const dir = makeTempDir('cgk-stats-filters-');
    const dbPath = join(dir, 'stats.db');
    const db = openDatabase(dbPath);
    try {
      const store = new TelemetryStore(db);
      const artifacts = new ArtifactStore(db);
      for (const [command, rule, size] of [
        ['custom small', 'generic', 20],
        ['custom large', 'generic', 30],
        ['rg test', 'search', 300],
      ] as const) {
        const artifact = artifacts.saveArtifact({
          command, cwd: dir, exitCode: 0, durationMs: 1, rule,
          lines: [{ stream: 'stdout', text: 'x' }], summaryText: 'x'.repeat(size),
        });
        store.recordEvent({
          tool: 'run_compact', target: rule, artifactId: artifact.id,
          baselineChars: 1, returnedChars: size, durationMs: 1,
        });
        for (let i = 0; i < (rule === 'search' ? 5 : 1); i++) {
          store.recordEvent({
            tool: 'fetch_chunk', target: artifact.id, artifactId: artifact.id,
            baselineChars: 1, returnedChars: size + 1, durationMs: 1,
          });
        }
      }
    } finally {
      db.close();
    }

    const summary = aggregateStats([dbPath], { rule: 'generic', suggestions: true, limit: 1 });
    expect(summary.calls).toBe(10);
    expect(summary.byRule).toMatchObject([{ rule: 'generic', calls: 4 }]);
    expect(summary.repos[0].byRule).toEqual(summary.byRule);
    expect(summary.topHeavyCalls.map((row) => row.returnedChars)).toEqual([31, 30, 21, 20]);
    expect(summary.suggestions).toMatchObject({
      genericCommands: [{ command: 'custom large' }],
      inflatedArtifacts: [{ command: 'custom large' }],
      topHeavyCalls: [{ tool: 'fetch_chunk', returnedChars: 31 }],
    });
  });

  it('migrates historical events and identifies their measurement alongside new events', () => {
    const dbPath = join(makeTempDir('cgk-legacy-'), 'legacy.db');
    const legacy = new DatabaseSync(dbPath);
    try {
      legacy.exec(`
        CREATE TABLE tool_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tool TEXT NOT NULL,
          target TEXT NOT NULL,
          baseline_chars INTEGER NOT NULL,
          returned_chars INTEGER NOT NULL,
          duration_ms INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        INSERT INTO tool_events(tool, target, baseline_chars, returned_chars, duration_ms, created_at)
        VALUES ('run_compact', 'generic', 21, 17, 5, 1);
      `);
    } finally {
      legacy.close();
    }

    const db = openDatabase(dbPath);
    try {
      new TelemetryStore(db).recordEvent({
        tool: 'run_compact', target: 'generic', baselineChars: 4, returnedChars: 22,
        durationMs: 8, createdAt: 2,
      });
    } finally {
      db.close();
    }

    const summary = aggregateStats([dbPath]);
    expect(summary).toMatchObject({
      calls: 2, legacyCalls: 1, baselineChars: 25, returnedChars: 39, savedTokens: -3.5,
    });
    expect(summary.topHeavyCalls).toMatchObject([
      { measurement: 'utf16_chars', returnedChars: 22 },
      { measurement: 'legacy_mixed', returnedChars: 17, baselineTokens: 5.25, artifactId: null },
    ]);
    expect(aggregateStats([dbPath], { sinceMs: 2 }).legacyCalls).toBe(0);
    expect(formatStatsReport(summary)).toContain('estimated tokens (net savings ~-3.5');
    expect(formatStatsReport(summary)).toContain('1 legacy calls measured with mixed byte/character');
  });

  it('records meta root_dir, filters by sinceMs, and computes token savings', () => {
    const dir = makeTempDir('cgk-telemetry-');
    const dbPath = join(dir, 'repo-a.db');
    const db = openDatabase(dbPath);
    try {
      const store = new TelemetryStore(db);
      store.setMeta('root_dir', 'C:\\Repos\\RepoA');
      expect(store.getMeta('root_dir')).toBe('C:\\Repos\\RepoA');

      const now = Date.now();
      store.recordEvent({
        tool: 'run_compact',
        target: 'dotnet',
        baselineChars: 4000,
        returnedChars: 400,
        durationMs: 120,
        createdAt: now - 10 * 86_400_000,
      });
      store.recordEvent({
        tool: 'run_compact',
        target: 'generic',
        baselineChars: 2000,
        returnedChars: 800,
        durationMs: 50,
        createdAt: now - 1_000,
      });

      const allSummary = store.getSummary(dbPath);
      expect(allSummary.calls).toBe(2);
      expect(allSummary.baselineTokens).toBe(1500);
      expect(allSummary.returnedTokens).toBe(300);
      expect(allSummary.savedTokens).toBe(1200);
      expect(allSummary.savedPct).toBe(80);
      expect(allSummary.genericCalls).toBe(1);

      const recentSummary = store.getSummary(dbPath, { sinceMs: now - 86_400_000 });
      expect(recentSummary.calls).toBe(1);
      expect(recentSummary.byRule[0].rule).toBe('generic');
    } finally {
      db.close();
    }
  });

  it('aggregates multiple DBs and formats a readable report', () => {
    const dir = makeTempDir('cgk-agg-');
    const dbA = join(dir, 'a.db');
    const dbB = join(dir, 'b.db');
    const missing = join(dir, 'missing.db');

    const connA = openDatabase(dbA);
    const connB = openDatabase(dbB);
    try {
      const storeA = new TelemetryStore(connA);
      storeA.setMeta('root_dir', 'C:\\Repos\\Alpha');
      storeA.recordEvent({
        tool: 'run_compact',
        target: 'vitest',
        baselineChars: 8000,
        returnedChars: 400,
        durationMs: 200,
      });

      const storeB = new TelemetryStore(connB);
      storeB.setMeta('root_dir', 'C:\\Repos\\Beta');
      storeB.recordEvent({
        tool: 'read_symbol',
        target: 'src/app.ts:main',
        baselineChars: 1600,
        returnedChars: 320,
        durationMs: 15,
      });
      storeB.recordEvent({
        tool: 'run_compact',
        target: 'generic',
        baselineChars: 1200,
        returnedChars: 600,
        durationMs: 40,
      });
    } finally {
      connA.close();
      connB.close();
    }

    const agg = aggregateStats([dbA, dbB, missing]);
    expect(agg.repos).toHaveLength(2);
    expect(agg.calls).toBe(3);
    expect(agg.genericCalls).toBe(1);
    expect(agg.savedTokens).toBeGreaterThan(2000);

    const report = formatStatsReport(agg);
    expect(report).toContain('Alpha');
    expect(report).toContain('Beta');
    expect(report).toContain('[fallback candidate]');
    expect(report).toContain('Top Heavy Calls');
  });

  it('instruments MCP tools without exceeding schema token budget and serves stats CLI', async () => {
    const ws = makeTempDir('cgk-mcp-tel-');
    const dbPath = join(ws, 'tel.db');
    const source = [
      '// Padding with Unicode: 雪 🌨',
      'export function helperA(): number {',
      '  return 1;',
      '}',
      '',
      'export function helperB(): number {',
      '  return 2;',
      '}',
    ].join('\n');
    writeFileSync(join(ws, 'sample.ts'), source, 'utf8');

    const instance = createGatekeeperServer({ rootDir: ws, dbPath });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await instance.server.connect(serverTransport);
    const client = new Client({ name: 'telemetry-test', version: '0.4.0' });
    await client.connect(clientTransport);

    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(7);
      const schemaTokens = encode(JSON.stringify(tools)).length;
      expect(schemaTokens).toBeLessThan(900);

      const outline = await client.callTool({
        name: 'symbol_outline', arguments: { file: 'sample.ts', limit: 1, query: 'helperB' },
      });
      const outlineText = (outline.content as Array<{ text: string }>)[0].text;
      expect(outlineText).toContain('helperB');
      expect(outlineText).not.toContain('helperA');
      const read = await client.callTool({
        name: 'read_symbol',
        arguments: { file: 'sample.ts', symbol: 'helperA' },
      });

      const summary = instance.telemetryStore.getSummary(dbPath);
      expect(summary.calls).toBe(2);
      expect(summary.byTool.map((t) => t.tool).sort()).toEqual([
        'read_symbol',
        'symbol_outline',
      ]);
      expect(summary.baselineChars).toBe(source.length * 2);
      expect(summary.returnedChars).toBe(
        outlineText.length + (read.content as Array<{ text: string }>)[0].text.length,
      );
    } finally {
      await client.close();
      await instance.close();
    }

    const cliPath = resolve('dist/src/cli.js');
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [cliPath, '--db', dbPath, 'stats', '--json'],
      { env: process.env },
    );
    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as { calls: number; repos: Array<{ rootDir: string }> };
    expect(parsed.calls).toBe(2);
    expect(parsed.repos[0].rootDir).toBe(ws);
  });

  it('prefers the new cache override and falls back to CGK_CACHE_DIR', () => {
    const legacyDir = makeTempDir('cgk-cache-');
    const cacheDir = makeTempDir('contextplane-cache-');
    vi.stubEnv('CGK_CACHE_DIR', legacyDir);
    vi.stubEnv('CONTEXTPLANE_CACHE_DIR', cacheDir);
    expect(getCacheDir()).toBe(cacheDir);
    vi.stubEnv('CONTEXTPLANE_CACHE_DIR', ' ');
    expect(getCacheDir()).toBe(legacyDir);
    vi.stubEnv('CONTEXTPLANE_CACHE_DIR', undefined);
    expect(getCacheDir()).toBe(legacyDir);
  });

  it('hides inactive DBs in report and prunes stale DBs', () => {
    const cacheDir = makeTempDir('cgk-prune-cache-');
    const realRepo = makeTempDir('cgk-real-repo-');
    const deletedRepo = join(cacheDir, 'does-not-exist-repo');

    const activeDb = join(cacheDir, 'active.db');
    const inactiveRealDb = join(cacheDir, 'inactive-real.db');
    const deletedRootDb = join(cacheDir, 'deleted-root.db');
    const orphanEmptyDb = join(cacheDir, 'orphan-empty.db');

    const c1 = openDatabase(activeDb);
    try {
      const s1 = new TelemetryStore(c1);
      s1.setMeta('root_dir', realRepo);
      s1.recordEvent({
        tool: 'run_compact',
        target: 'vitest',
        baselineChars: 2000,
        returnedChars: 200,
        durationMs: 25,
      });
    } finally {
      c1.close();
    }

    const c2 = openDatabase(inactiveRealDb);
    try {
      new TelemetryStore(c2).setMeta('root_dir', realRepo);
    } finally {
      c2.close();
    }

    const c3 = openDatabase(deletedRootDb);
    try {
      const s3 = new TelemetryStore(c3);
      s3.setMeta('root_dir', deletedRepo);
      s3.recordEvent({
        tool: 'repo_map',
        target: '.',
        baselineChars: 100,
        returnedChars: 100,
        durationMs: 5,
      });
    } finally {
      c3.close();
    }

    openDatabase(orphanEmptyDb).close();

    const agg = aggregateStats([activeDb, inactiveRealDb]);
    const report = formatStatsReport(agg);
    expect(report).toContain('1 active repo, 1 inactive DB(s)');
    expect(report).not.toContain('inactive-real.db');

    const pruned = pruneStaleCacheDbs(cacheDir);
    expect(pruned).toEqual({ removed: 2, kept: 2 });
    expect(existsSync(activeDb)).toBe(true);
    expect(existsSync(inactiveRealDb)).toBe(true);
    expect(existsSync(deletedRootDb)).toBe(false);
    expect(existsSync(orphanEmptyDb)).toBe(false);
  });

  it('attributes run_compact and fetch_chunk to getWorkspace(cwd) and skips locked DBs during prune', async () => {
    const cacheDir = makeTempDir('cgk-ws-attr-cache-');
    const defaultRepo = makeTempDir('cgk-default-repo-');
    const otherRepo = makeTempDir('cgk-other-repo-');

    const prevEnv = process.env.CONTEXTPLANE_CACHE_DIR;
    process.env.CONTEXTPLANE_CACHE_DIR = cacheDir;

    try {
      const instance = createGatekeeperServer({ rootDir: defaultRepo });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await instance.server.connect(serverTransport);
      const client = new Client({ name: 'attr-test', version: '0.5.0' });
      await client.connect(clientTransport);

      try {
        const runRes = await client.callTool({
          name: 'run_compact',
          arguments: {
            command: 'node -e "console.log(\'hello from other repo\')"',
            cwd: otherRepo,
          },
        });
        const text = (runRes.content as Array<{ text: string }>)[0].text;
        const artMatch = text.match(/artifact_id=(art_[0-9a-f]{8})/);
        expect(artMatch).not.toBeNull();

        await client.callTool({
          name: 'fetch_chunk',
          arguments: {
            artifact_id: artMatch![1],
            line_range: '1-5',
          },
        });

        // Create an orphan empty DB and hold an open SQLite handle on Windows to simulate EBUSY.
        const lockedOrphanDb = join(cacheDir, 'locked-orphan.db');
        const heldConn = openDatabase(lockedOrphanDb);
        try {
          const pruneRes = pruneStaleCacheDbs(cacheDir);
          expect(pruneRes.kept).toBeGreaterThanOrEqual(2);
        } finally {
          heldConn.close();
        }
      } finally {
        await client.close();
        await instance.close();
      }

      const otherDbPath = getDefaultDbPath(otherRepo);
      const agg = aggregateStats([getDefaultDbPath(defaultRepo), otherDbPath]);
      const otherSummary = agg.repos.find((r) => r.rootDir === otherRepo);
      const defaultSummary = agg.repos.find((r) => r.rootDir === defaultRepo);
      expect(otherSummary?.calls).toBe(2);
      expect(defaultSummary?.calls).toBe(0);
    } finally {
      if (prevEnv === undefined) delete process.env.CONTEXTPLANE_CACHE_DIR;
      else process.env.CONTEXTPLANE_CACHE_DIR = prevEnv;
    }
  });
});

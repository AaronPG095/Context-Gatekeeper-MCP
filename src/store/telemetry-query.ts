import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getCacheDir, getDefaultDbPath } from './db.js';

const EVENT_RULE = "CASE WHEN tool = 'run_compact' THEN target ELSE rule END";

/**
 * Lists all `.db` files inside the ContextPlane cache directory.
 */
export function listCacheDbPaths(cacheDir: string = getCacheDir()): string[] {
  if (!existsSync(cacheDir)) return [];
  return readdirSync(cacheDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.db'))
    .map((entry) => join(cacheDir, entry.name))
    .sort();
}

export function telemetryDbPaths(root: string, dbPath: string | undefined, scope: 'workspace' | 'cache' | 'both'): string[] {
  const local = scope === 'cache' ? [] : [dbPath ?? getDefaultDbPath(root)];
  return scope === 'workspace' ? local : [...local, ...listCacheDbPaths()];
}

type EventTotals = {
  tool: string;
  attributed_rule: string | null;
  calls: number;
  runs: number;
  legacy_calls: number;
  baseline_chars: number;
  returned_chars: number;
  avg_duration_ms: number;
};

/** Read model for both repository statistics and session ledger reporting. */
export class TelemetryQuery {
  constructor(private readonly db: DatabaseSync) {}

  rootDirectory(fallback: string): string {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'root_dir'").get();
    return String(row?.value ?? fallback);
  }

  hasSessions(): boolean {
    return this.db.prepare('PRAGMA table_info(tool_events)').all().some((column) => column.name === 'session_id');
  }

  latestSession(): { session_id: string; created_at: number } | undefined {
    return this.db.prepare(`
      SELECT session_id, created_at FROM tool_events
      WHERE session_id IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1
    `).get() as { session_id: string; created_at: number } | undefined;
  }

  eventTotals(
    group: 'tool' | 'rule' | 'session',
    filter: { sinceMs: number } | { sessionId: string },
  ): EventTotals[] {
    const grouping = group === 'session' ? 'tool, attributed_rule' : group === 'tool' ? 'tool' : 'attributed_rule';
    const where = 'sessionId' in filter ? 'session_id = ?' : group === 'rule'
      ? "(tool = 'run_compact' OR rule IS NOT NULL) AND created_at >= ?" : 'created_at >= ?';
    return this.db.prepare(`
      SELECT tool, ${EVENT_RULE} AS attributed_rule, COUNT(*) AS calls,
        SUM(tool = 'run_compact') AS runs, SUM(measurement = 'legacy_mixed') AS legacy_calls,
        SUM(baseline_chars) AS baseline_chars, SUM(returned_chars) AS returned_chars,
        AVG(duration_ms) AS avg_duration_ms
      FROM tool_events WHERE ${where}
      GROUP BY ${grouping} ORDER BY calls DESC, ${grouping}
    `).all('sessionId' in filter ? filter.sessionId : filter.sinceMs) as EventTotals[];
  }

  activeArtifacts(sessionId: string): Array<{ id: string; calls: number; lastUsedAt: number }> {
    return this.db.prepare(`
      SELECT a.id, COUNT(*) AS calls, MAX(e.created_at) AS lastUsedAt
      FROM tool_events e JOIN artifacts a ON a.id = e.artifact_id
      WHERE e.session_id = ? GROUP BY a.id ORDER BY lastUsedAt DESC, a.id
    `).all(sessionId) as Array<{ id: string; calls: number; lastUsedAt: number }>;
  }

  heavyCalls(sinceMs: number, rule?: string) {
    return this.db
      .prepare(
        `SELECT tool, target, artifact_id, measurement, baseline_chars, returned_chars, duration_ms, created_at
         FROM tool_events
         WHERE created_at >= ? AND (? IS NULL OR (${EVENT_RULE}) = ?)
         ORDER BY returned_chars DESC, created_at DESC
         LIMIT 5`,
      )
      .all(sinceMs, rule ?? null, rule ?? null) as Array<{
      tool: string;
      target: string;
      artifact_id: string | null;
      measurement: 'utf16_chars' | 'legacy_mixed';
      baseline_chars: number;
      returned_chars: number;
      duration_ms: number;
      created_at: number;
    }>;
  }

  artifactSummaries(sinceMs: number) {
    return this.db.prepare(`
      SELECT id, command, cwd, raw_bytes, summary_bytes, created_at, rule, summary_text
      FROM artifacts WHERE created_at >= ?
    `).iterate(sinceMs) as Iterable<{
      id: string; command: string; cwd: string; raw_bytes: number; summary_bytes: number;
      created_at: number; rule: string | null; summary_text: string;
    }>;
  }
}

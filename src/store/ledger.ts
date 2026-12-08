import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withTransaction } from './db.js';
import { estimateTokens, EVENT_RULE } from './telemetry.js';

export function newSessionId(): string {
  return process.env.CONTEXTPLANE_SESSION_ID?.trim() || randomUUID();
}

interface Usage {
  calls: number;
  baselineTokens: number;
  returnedTokens: number;
  savedTokens: number;
}

interface ActiveArtifact {
  id: string;
  rootDir: string;
  calls: number;
  lastUsedAt: number;
}

export interface SessionLedger {
  schemaVersion: 1;
  sessionId: string | null;
  tokenEstimate: 'utf16_chars_div_4';
  totals: Usage;
  byTool: Array<Usage & { tool: string }>;
  byRule: Array<Usage & { rule: string }>;
  activeArtifacts: ActiveArtifact[];
}

function emptyUsage(): Usage {
  return { calls: 0, baselineTokens: 0, returnedTokens: 0, savedTokens: 0 };
}

function addUsage(total: Usage, data: Usage): void {
  total.calls += data.calls;
  total.baselineTokens += data.baselineTokens;
  total.returnedTokens += data.returnedTokens;
  total.savedTokens += data.savedTokens;
}

type Latest = { session_id: string; created_at: number };
type EventTotals = { tool: string; attributed_rule: string | null; calls: number; baseline_chars: number; returned_chars: number };

function recordUsage(group: Map<string, Usage>, key: string, delta: Usage): void {
  const usage = group.get(key) ?? emptyUsage();
  addUsage(usage, delta);
  group.set(key, usage);
}

/** Match one session across selected repository caches and their retained artifacts. */
export function readSessionLedger(paths: readonly string[], requestedSessionId?: string): SessionLedger {
  const sources: Array<{ db: DatabaseSync; path: string }> = [];
  try {
    let latest: Latest | undefined;
    for (const path of new Set(paths.map((path) => resolve(path)))) {
      if (!existsSync(path)) continue;
      const db = new DatabaseSync(path, { readOnly: true });
      if (!db.prepare('PRAGMA table_info(tool_events)').all().some((column) => column.name === 'session_id')) {
        db.close();
        continue;
      }
      sources.push({ db, path });
      if (requestedSessionId !== undefined) continue;
      const event = db.prepare(`
        SELECT session_id, created_at FROM tool_events
        WHERE session_id IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1
      `).get() as Latest | undefined;
      if (event && (!latest || event.created_at > latest.created_at)) latest = event;
    }

    const sessionId = requestedSessionId ?? latest?.session_id ?? null;
    const tools = new Map<string, Usage>();
    const rules = new Map<string, Usage>();
    const activeArtifacts: ActiveArtifact[] = [];
    for (const { db, path } of sources) {
      if (!sessionId) break;
      withTransaction(db, 'read', () => {
        const rows = db.prepare(`
          SELECT tool, ${EVENT_RULE} AS attributed_rule, COUNT(*) AS calls,
                 SUM(baseline_chars) AS baseline_chars, SUM(returned_chars) AS returned_chars
          FROM tool_events WHERE session_id = ? GROUP BY tool, attributed_rule
        `).all(sessionId) as EventTotals[];
        for (const row of rows) {
          const baselineTokens = estimateTokens(row.baseline_chars);
          const returnedTokens = estimateTokens(row.returned_chars);
          const usage = { calls: row.calls, baselineTokens, returnedTokens, savedTokens: baselineTokens - returnedTokens };
          recordUsage(tools, row.tool, usage);
          if (row.attributed_rule) recordUsage(rules, row.attributed_rule, usage);
        }

        const root = db.prepare("SELECT value FROM meta WHERE key = 'root_dir'").get();
        const artifacts = db.prepare(`
          SELECT a.id, COUNT(*) AS calls, MAX(e.created_at) AS lastUsedAt
          FROM tool_events e JOIN artifacts a ON a.id = e.artifact_id
          WHERE e.session_id = ? GROUP BY a.id ORDER BY lastUsedAt DESC, a.id
        `).all(sessionId) as Array<Omit<ActiveArtifact, 'rootDir'>>;
        for (const artifact of artifacts) activeArtifacts.push({ ...artifact, rootDir: String(root?.value ?? path) });
      });
    }
    const byTool = [...tools.keys()].sort().map((tool) => ({ tool, ...tools.get(tool)! }));
    const byRule = [...rules.keys()].sort().map((rule) => ({ rule, ...rules.get(rule)! }));
    const totals = emptyUsage();
    for (const row of byTool) addUsage(totals, row);
    activeArtifacts.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    return { schemaVersion: 1, sessionId, tokenEstimate: 'utf16_chars_div_4', totals, byTool, byRule, activeArtifacts };
  } finally {
    for (const { db } of sources) db.close();
  }
}

export function formatSessionLedger(ledger: SessionLedger): string {
  if (!ledger.sessionId) return 'No recorded sessions.';
  const { totals, byTool, byRule, activeArtifacts } = ledger;
  return [
    `Session ${ledger.sessionId}: ${totals.calls} calls, ${totals.savedTokens} estimated tokens saved (${totals.baselineTokens} → ${totals.returnedTokens})`,
    '',
    ...byTool.map((row) => `- ${row.tool}: ${row.calls} calls, ${row.savedTokens} tokens saved`),
    ...byRule.map((row) => `- Rule ${row.rule}: ${row.calls} calls, ${row.savedTokens} tokens saved`),
    '',
    `Active artifacts: ${activeArtifacts.length}`,
    ...activeArtifacts.map(({ id, rootDir }) => `- ${id} (${rootDir})`),
  ].join('\n');
}

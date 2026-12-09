import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withTransaction } from './db.js';
import { TelemetryQuery } from './telemetry-query.js';
import { estimateTokens } from './telemetry.js';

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

function recordUsage(group: Map<string, Usage>, key: string, delta: Usage): void {
  const usage = group.get(key) ?? emptyUsage();
  addUsage(usage, delta);
  group.set(key, usage);
}

/** Match one session across selected repository caches and their retained artifacts. */
export function readSessionLedger(paths: readonly string[], requestedSessionId?: string): SessionLedger {
  const sources: Array<{ db: DatabaseSync; query: TelemetryQuery; path: string }> = [];
  try {
    let latest: ReturnType<TelemetryQuery['latestSession']>;
    for (const path of new Set(paths.map((path) => resolve(path)))) {
      if (!existsSync(path)) continue;
      const db = new DatabaseSync(path, { readOnly: true });
      const query = new TelemetryQuery(db);
      sources.push({ db, query, path });
      if (!query.hasSessions()) {
        sources.pop();
        db.close();
        continue;
      }
      if (requestedSessionId !== undefined) continue;
      const event = query.latestSession();
      if (event && (!latest || event.created_at > latest.created_at)) latest = event;
    }

    const sessionId = requestedSessionId ?? latest?.session_id ?? null;
    const tools = new Map<string, Usage>();
    const rules = new Map<string, Usage>();
    const activeArtifacts: ActiveArtifact[] = [];
    for (const { db, query, path } of sources) {
      if (!sessionId) break;
      withTransaction(db, 'read', () => {
        const rows = query.eventTotals('session', { sessionId });
        for (const row of rows) {
          const baselineTokens = estimateTokens(row.baseline_chars);
          const returnedTokens = estimateTokens(row.returned_chars);
          const usage = { calls: row.calls, baselineTokens, returnedTokens, savedTokens: baselineTokens - returnedTokens };
          recordUsage(tools, row.tool, usage);
          if (row.attributed_rule) recordUsage(rules, row.attributed_rule, usage);
        }

        const rootDir = query.rootDirectory(path);
        for (const artifact of query.activeArtifacts(sessionId)) activeArtifacts.push({ ...artifact, rootDir });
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

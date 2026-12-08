import { existsSync, readdirSync, rmSync } from 'node:fs';
import path, { basename, join, win32 } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { selectRule } from '../compress/registry.js';
import { getCacheDir, openDatabase } from './db.js';

export type ToolName =
  | 'run_compact'
  | 'fetch_chunk'
  | 'repo_map'
  | 'symbol_outline'
  | 'read_symbol'
  | 'edit_symbol'
  | 'find_references';

export interface RecordToolEventInput {
  tool: ToolName;
  target: string;
  artifactId?: string;
  baselineChars: number;
  returnedChars: number;
  durationMs: number;
  createdAt?: number;
  sessionId?: string;
}

export interface StatsOptions {
  sinceMs?: number;
  suggestions?: boolean;
  rule?: string;
  limit?: number;
}

export interface ToolStatsRow {
  tool: string;
  calls: number;
  baselineChars: number;
  returnedChars: number;
  baselineTokens: number;
  returnedTokens: number;
  savedTokens: number;
  savedPct: number;
  avgDurationMs: number;
}

export interface RuleStatsRow {
  rule: string;
  calls: number;
  baselineChars: number;
  returnedChars: number;
  baselineTokens: number;
  returnedTokens: number;
  savedTokens: number;
  savedPct: number;
}

export interface HeavyCallRow {
  repo: string;
  tool: string;
  target: string;
  artifactId: string | null;
  measurement: 'utf16_chars' | 'legacy_mixed';
  baselineTokens: number;
  returnedTokens: number;
  returnedChars: number;
  durationMs: number;
  createdAt: number;
}

export interface RepoStatsSummary {
  dbPath: string;
  rootDir: string;
  label?: string;
  calls: number;
  legacyCalls: number;
  baselineChars: number;
  returnedChars: number;
  baselineTokens: number;
  returnedTokens: number;
  savedTokens: number;
  savedPct: number;
  genericCalls: number;
  byTool: ToolStatsRow[];
  byRule: RuleStatsRow[];
  topHeavyCalls: HeavyCallRow[];
}

export interface AggregateStatsSummary {
  repos: RepoStatsSummary[];
  repoCounts?: { active: number; inactive: number };
  calls: number;
  legacyCalls: number;
  baselineChars: number;
  returnedChars: number;
  baselineTokens: number;
  returnedTokens: number;
  savedTokens: number;
  savedPct: number;
  genericCalls: number;
  byTool: ToolStatsRow[];
  byRule: RuleStatsRow[];
  topHeavyCalls: HeavyCallRow[];
  suggestions?: StatsSuggestions;
}

interface ArtifactSuggestion {
  id: string;
  command: string;
  cwd: string;
  raw_bytes: number;
  summary_bytes: number;
  created_at: number;
}

interface StatsSuggestions {
  genericCommands: Array<{ command: string; calls: number; summary_bytes: number }>;
  inflatedArtifacts: ArtifactSuggestion[];
  topHeavyCalls: HeavyCallRow[];
}

export function estimateTokens(chars: number): number {
  return chars / 4;
}

function calcSavedPct(baselineTokens: number, savedTokens: number): number {
  if (baselineTokens <= 0) return 0;
  return Math.round((savedTokens / baselineTokens) * 1000) / 10;
}

export const EVENT_RULE = "CASE WHEN tool = 'run_compact' THEN target ELSE rule END";

function getRepoPath(rootDir: string) {
  const paths = /^(?:[a-z]:[\\/]|\\\\)/i.test(rootDir) ||
    (rootDir.startsWith('//') && win32.isAbsolute(rootDir)) ? win32 : path;
  const root = paths.resolve(rootDir);
  const parent = paths.dirname(root);
  const name = paths.basename(root) || root;
  const parentName = paths.basename(parent) || parent;
  const normalizeCase = (value: string) => paths === win32 ? value.toLowerCase() : value;
  return {
    name,
    parent,
    parentName,
    nameKey: normalizeCase(name),
    rootKey: normalizeCase(root),
    parentNameKey: normalizeCase(parentName),
  };
}

function labelWorktrees(repos: RepoStatsSummary[]): void {
  const paths = repos.map((repo) => getRepoPath(repo.rootDir));
  const groups = new Map<string, Map<string, string>>();
  for (const { nameKey, rootKey, parentNameKey } of paths) {
    const group = groups.get(nameKey) ?? new Map<string, string>();
    group.set(rootKey, parentNameKey);
    groups.set(nameKey, group);
  }

  for (const [index, repo] of repos.entries()) {
    const { name, parent, parentName, nameKey, rootKey, parentNameKey } = paths[index];
    const group = groups.get(nameKey);
    if (!group || group.size < 2) continue;

    const sharedParentName = [...group].some(([root, parentKey]) =>
      root !== rootKey && parentKey === parentNameKey,
    );
    repo.label = `${name} (${sharedParentName ? parent : parentName})`;
    for (const call of repo.topHeavyCalls) call.repo = repo.label;
  }
}

/**
 * Stores and queries local per-repository tool-call telemetry (`meta` and `tool_events`).
 */
export class TelemetryStore {
  constructor(private readonly db: DatabaseSync) {}

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO meta(key, value) VALUES(?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  recordEvent(input: RecordToolEventInput): void {
    const returnedChars = Math.max(0, Math.round(input.returnedChars));
    const baselineChars = Math.max(0, Math.round(input.baselineChars));
    const durationMs = Math.max(0, Math.round(input.durationMs));
    const createdAt = input.createdAt ?? Date.now();

    this.db
      .prepare(
        `INSERT INTO tool_events(
           tool, target, baseline_chars, returned_chars, duration_ms, created_at,
           measurement, artifact_id, rule, session_id
         ) VALUES(?, ?, ?, ?, ?, ?, 'utf16_chars', ?, (SELECT rule FROM artifacts WHERE id = ?), ?)`,
      )
      .run(input.tool, input.target, baselineChars, returnedChars, durationMs, createdAt,
        input.artifactId ?? null, input.artifactId ?? null, input.sessionId ?? null);
  }

  getSummary(dbPath: string, options: StatsOptions = {}): RepoStatsSummary {
    const sinceMs = options.sinceMs ?? 0;
    const rootDir = this.getMeta('root_dir') ?? dbPath;

    const toolRows = this.db
      .prepare(
        `SELECT
           tool,
           COUNT(*) AS calls,
           SUM(measurement = 'legacy_mixed') AS legacy_calls,
           COALESCE(SUM(baseline_chars), 0) AS baseline_chars,
           COALESCE(SUM(returned_chars), 0) AS returned_chars,
           COALESCE(AVG(duration_ms), 0) AS avg_duration_ms
         FROM tool_events
         WHERE created_at >= ?
         GROUP BY tool
         ORDER BY calls DESC, tool ASC`,
      )
      .all(sinceMs) as Array<{
      tool: string;
      calls: number;
      legacy_calls: number;
      baseline_chars: number;
      returned_chars: number;
      avg_duration_ms: number;
    }>;

    const byTool: ToolStatsRow[] = toolRows.map((row) => {
      const baselineTokens = estimateTokens(row.baseline_chars);
      const returnedTokens = estimateTokens(row.returned_chars);
      const savedTokens = baselineTokens - returnedTokens;
      return {
        tool: row.tool,
        calls: row.calls,
        baselineChars: row.baseline_chars,
        returnedChars: row.returned_chars,
        baselineTokens,
        returnedTokens,
        savedTokens,
        savedPct: calcSavedPct(baselineTokens, savedTokens),
        avgDurationMs: Math.round(row.avg_duration_ms),
      };
    });

    const ruleRows = this.db
      .prepare(
        `SELECT
           ${EVENT_RULE} AS attributed_rule,
           COUNT(*) AS calls,
           SUM(tool = 'run_compact') AS runs,
           COALESCE(SUM(baseline_chars), 0) AS baseline_chars,
           COALESCE(SUM(returned_chars), 0) AS returned_chars
         FROM tool_events
         WHERE (tool = 'run_compact' OR rule IS NOT NULL) AND created_at >= ?
         GROUP BY attributed_rule
         ORDER BY calls DESC, attributed_rule ASC`,
      )
      .all(sinceMs) as Array<{
      attributed_rule: string;
      calls: number;
      runs: number;
      baseline_chars: number;
      returned_chars: number;
    }>;

    const matchingRules = ruleRows.filter((row) =>
      options.rule === undefined || row.attributed_rule === options.rule,
    );
    const byRule: RuleStatsRow[] = matchingRules.map((row) => {
      const baselineTokens = estimateTokens(row.baseline_chars);
      const returnedTokens = estimateTokens(row.returned_chars);
      const savedTokens = baselineTokens - returnedTokens;
      return {
        rule: row.attributed_rule,
        calls: row.calls,
        baselineChars: row.baseline_chars,
        returnedChars: row.returned_chars,
        baselineTokens,
        returnedTokens,
        savedTokens,
        savedPct: calcSavedPct(baselineTokens, savedTokens),
      };
    });

    const heavyRows = this.db
      .prepare(
        `SELECT tool, target, artifact_id, measurement, baseline_chars, returned_chars, duration_ms, created_at
         FROM tool_events
         WHERE created_at >= ? AND (? IS NULL OR (${EVENT_RULE}) = ?)
         ORDER BY returned_chars DESC, created_at DESC
         LIMIT 5`,
      )
      .all(sinceMs, options.rule ?? null, options.rule ?? null) as Array<{
      tool: string;
      target: string;
      artifact_id: string | null;
      measurement: HeavyCallRow['measurement'];
      baseline_chars: number;
      returned_chars: number;
      duration_ms: number;
      created_at: number;
    }>;

    const repoLabel = getRepoPath(rootDir).name;
    const topHeavyCalls: HeavyCallRow[] = heavyRows.map((row) => ({
      repo: repoLabel,
      tool: row.tool,
      target: row.target,
      artifactId: row.artifact_id,
      measurement: row.measurement,
      baselineTokens: estimateTokens(row.baseline_chars),
      returnedTokens: estimateTokens(row.returned_chars),
      returnedChars: row.returned_chars,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
    }));

    const calls = byTool.reduce((sum, r) => sum + r.calls, 0);
    const baselineChars = byTool.reduce((sum, r) => sum + r.baselineChars, 0);
    const returnedChars = byTool.reduce((sum, r) => sum + r.returnedChars, 0);
    const baselineTokens = estimateTokens(baselineChars);
    const returnedTokens = estimateTokens(returnedChars);
    const savedTokens = baselineTokens - returnedTokens;
    const genericCalls = ruleRows.find((r) => r.attributed_rule === 'generic')?.runs ?? 0;

    return {
      dbPath,
      rootDir,
      calls,
      legacyCalls: toolRows.reduce((sum, row) => sum + row.legacy_calls, 0),
      baselineChars,
      returnedChars,
      baselineTokens,
      returnedTokens,
      savedTokens,
      savedPct: calcSavedPct(baselineTokens, savedTokens),
      genericCalls,
      byTool,
      byRule,
      topHeavyCalls,
    };
  }
}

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

/**
 * Aggregates local telemetry summaries across one or more SQLite cache databases.
 */
export function aggregateStats(
  dbPaths: string[],
  options: StatsOptions = {},
): AggregateStatsSummary {
  const limit = options.limit !== undefined && Number.isSafeInteger(options.limit) && options.limit >= 0
    ? options.limit
    : undefined;
  const repos: RepoStatsSummary[] = [];
  const genericCommands = new Map<string, StatsSuggestions['genericCommands'][number]>();
  const inflatedArtifacts: ArtifactSuggestion[] = [];

  for (const dbPath of dbPaths) {
    if (!existsSync(dbPath)) continue;
    const db = openDatabase(dbPath);
    try {
      const store = new TelemetryStore(db);
      repos.push(store.getSummary(dbPath, options));
      if (options.suggestions) {
        const artifacts = db.prepare(
          `SELECT id, command, cwd, raw_bytes, summary_bytes, created_at, rule, summary_text
           FROM artifacts
           WHERE created_at >= ?`,
        ).iterate(options.sinceMs ?? 0) as Iterable<ArtifactSuggestion & {
          rule: string | null;
          summary_text: string;
        }>;
        for (const { rule, summary_text, ...artifact } of artifacts) {
          const currentRule = rule ?? selectRule(artifact.command);
          // Legacy artifacts predate the search rule and can have headerless summaries.
          const generic = currentRule === 'generic' || (rule === null &&
            (currentRule === 'search' || /^\[generic(?::json)?\] exit=/.test(summary_text)));
          if (options.rule !== undefined && options.rule !== (generic ? 'generic' : currentRule)) continue;
          if (artifact.summary_bytes > artifact.raw_bytes) inflatedArtifacts.push(artifact);
          if (!generic) continue;

          const totals = genericCommands.get(artifact.command) ?? {
            command: artifact.command, calls: 0, summary_bytes: 0,
          };
          totals.calls += 1;
          totals.summary_bytes += artifact.summary_bytes;
          genericCommands.set(artifact.command, totals);
        }
      }
    } finally {
      db.close();
    }
  }

  repos.sort((a, b) => b.calls - a.calls || a.rootDir.localeCompare(b.rootDir));
  labelWorktrees(repos);

  const toolMap = new Map<
    string,
    { calls: number; baselineChars: number; returnedChars: number; weightedDuration: number }
  >();
  const ruleMap = new Map<
    string,
    { calls: number; baselineChars: number; returnedChars: number }
  >();
  const allHeavy: HeavyCallRow[] = [];

  for (const repo of repos) {
    for (const row of repo.byTool) {
      const prev = toolMap.get(row.tool) ?? {
        calls: 0,
        baselineChars: 0,
        returnedChars: 0,
        weightedDuration: 0,
      };
      prev.calls += row.calls;
      prev.baselineChars += row.baselineChars;
      prev.returnedChars += row.returnedChars;
      prev.weightedDuration += row.avgDurationMs * row.calls;
      toolMap.set(row.tool, prev);
    }
    for (const row of repo.byRule) {
      const prev = ruleMap.get(row.rule) ?? {
        calls: 0,
        baselineChars: 0,
        returnedChars: 0,
      };
      prev.calls += row.calls;
      prev.baselineChars += row.baselineChars;
      prev.returnedChars += row.returnedChars;
      ruleMap.set(row.rule, prev);
    }
    allHeavy.push(...repo.topHeavyCalls);
  }

  const byTool: ToolStatsRow[] = [...toolMap.entries()]
    .map(([tool, agg]) => {
      const baselineTokens = estimateTokens(agg.baselineChars);
      const returnedTokens = estimateTokens(agg.returnedChars);
      const savedTokens = baselineTokens - returnedTokens;
      return {
        tool,
        calls: agg.calls,
        baselineChars: agg.baselineChars,
        returnedChars: agg.returnedChars,
        baselineTokens,
        returnedTokens,
        savedTokens,
        savedPct: calcSavedPct(baselineTokens, savedTokens),
        avgDurationMs: agg.calls > 0 ? Math.round(agg.weightedDuration / agg.calls) : 0,
      };
    })
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));

  const byRule: RuleStatsRow[] = [...ruleMap.entries()]
    .map(([rule, agg]) => {
      const baselineTokens = estimateTokens(agg.baselineChars);
      const returnedTokens = estimateTokens(agg.returnedChars);
      const savedTokens = baselineTokens - returnedTokens;
      return {
        rule,
        ...agg,
        baselineTokens,
        returnedTokens,
        savedTokens,
        savedPct: calcSavedPct(baselineTokens, savedTokens),
      };
    })
    .sort((a, b) => b.calls - a.calls || a.rule.localeCompare(b.rule));

  allHeavy.sort((a, b) => b.returnedChars - a.returnedChars || b.createdAt - a.createdAt);

  const calls = repos.reduce((sum, r) => sum + r.calls, 0);
  const baselineChars = repos.reduce((sum, r) => sum + r.baselineChars, 0);
  const returnedChars = repos.reduce((sum, r) => sum + r.returnedChars, 0);
  const baselineTokens = estimateTokens(baselineChars);
  const returnedTokens = estimateTokens(returnedChars);
  const savedTokens = baselineTokens - returnedTokens;
  const genericCalls = repos.reduce((sum, r) => sum + r.genericCalls, 0);
  const active = repos.filter((repo) => repo.calls > 0).length;
  const suggestionLimit = Math.min(5, limit ?? 5);

  return {
    repos: repos.slice(0, limit),
    ...(limit !== undefined && limit < repos.length && {
      repoCounts: { active, inactive: repos.length - active },
    }),
    calls,
    legacyCalls: repos.reduce((sum, repo) => sum + repo.legacyCalls, 0),
    baselineChars,
    returnedChars,
    baselineTokens,
    returnedTokens,
    savedTokens,
    savedPct: calcSavedPct(baselineTokens, savedTokens),
    genericCalls,
    byTool,
    byRule,
    topHeavyCalls: allHeavy.slice(0, 8),
    ...(options.suggestions && {
      suggestions: {
        genericCommands: [...genericCommands.values()]
          .sort((a, b) => b.summary_bytes - a.summary_bytes || a.command.localeCompare(b.command))
          .slice(0, suggestionLimit),
        inflatedArtifacts: inflatedArtifacts.sort((a, b) =>
          (b.summary_bytes - b.raw_bytes) - (a.summary_bytes - a.raw_bytes) || b.created_at - a.created_at,
        ).slice(0, limit),
        topHeavyCalls: allHeavy.slice(0, suggestionLimit),
      },
    }),
  };
}

export interface PruneResult {
  removed: number;
  kept: number;
}

/**
 * Removes stale/orphaned `.db` files (and `-wal`/`-shm` sidecars) from `cacheDir`
 * when their recorded `root_dir` no longer exists on disk or when they have
 * neither recorded `tool_events` nor `artifacts`.
 */
export function pruneStaleCacheDbs(cacheDir: string = getCacheDir()): PruneResult {
  let removed = 0;
  let kept = 0;

  for (const dbPath of listCacheDbPaths(cacheDir)) {
    let shouldRemove = false;
    const db = openDatabase(dbPath);
    try {
      const store = new TelemetryStore(db);
      const rootDir = store.getMeta('root_dir');
      const events = (
        db.prepare('SELECT COUNT(*) AS cnt FROM tool_events').get() as { cnt: number }
      ).cnt;
      const artifacts = (
        db.prepare('SELECT COUNT(*) AS cnt FROM artifacts').get() as { cnt: number }
      ).cnt;

      if (rootDir && !existsSync(rootDir)) {
        shouldRemove = true;
      } else if (!rootDir && events === 0 && artifacts === 0) {
        shouldRemove = true;
      }
    } finally {
      db.close();
    }

    if (shouldRemove) {
      try {
        rmSync(dbPath, { force: true });
        rmSync(`${dbPath}-wal`, { force: true });
        rmSync(`${dbPath}-shm`, { force: true });
        removed += 1;
      } catch {
        // Skip DBs currently locked by a live MCP server process (EBUSY/EPERM on Windows).
        kept += 1;
      }
    } else {
      kept += 1;
    }
  }

  return { removed, kept };
}

/**
 * Formats an aggregated telemetry summary into a concise plain-text CLI report.
 */
export function formatStatsReport(summary: AggregateStatsSummary): string {
  const activeRepos = summary.repos.filter((r) => r.calls > 0);
  const activeCount = summary.repoCounts?.active ?? activeRepos.length;
  const inactiveCount = summary.repoCounts?.inactive ?? summary.repos.length - activeRepos.length;
  const inactiveNote = inactiveCount > 0 ? `, ${inactiveCount} inactive DB(s)` : '';

  if (summary.calls === 0) {
    return `ContextPlane Stats: 0 recorded tool calls yet${inactiveNote}.`;
  }

  const lines: string[] = [
    `ContextPlane Stats (${activeCount} active repo${activeCount === 1 ? '' : 's'}${inactiveNote}, ${summary.calls} calls)`,
    `Overall: ~${summary.baselineTokens.toLocaleString('en-US')} -> ~${summary.returnedTokens.toLocaleString('en-US')} estimated tokens (net savings ~${summary.savedTokens.toLocaleString('en-US')}, ${summary.savedPct}%)`,
  ];
  if (summary.legacyCalls > 0) {
    lines.push(`Includes ${summary.legacyCalls} legacy calls measured with mixed byte/character baselines and an upward clamp.`);
  }

  if (activeRepos.length > 0) {
    lines.push('', 'Repos:');
    for (const repo of activeRepos) {
      const label = repo.label ?? getRepoPath(repo.rootDir).name;
      lines.push(
        `  - ${label}: ${repo.calls} calls | net savings ~${repo.savedTokens.toLocaleString('en-US')} estimated tokens (${repo.savedPct}%) | generic=${repo.genericCalls}`,
      );
    }
  }

  if (summary.byTool.length > 0) {
    lines.push('', 'By Tool:');
    for (const row of summary.byTool) {
      lines.push(
        `  - ${row.tool}: ${row.calls} calls | ~${row.baselineTokens} -> ~${row.returnedTokens} estimated tokens (net ~${row.savedTokens}) | avg ${row.avgDurationMs}ms`,
      );
    }
  }

  if (summary.byRule.length > 0) {
    lines.push('', 'run_compact Rules:');
    for (const row of summary.byRule) {
      const note = row.rule === 'generic' ? ' [fallback candidate]' : '';
      lines.push(
        `  - ${row.rule}: ${row.calls} calls | ~${row.baselineTokens} -> ~${row.returnedTokens} estimated tokens (net ~${row.savedTokens})${note}`,
      );
    }
  }

  if (summary.topHeavyCalls.length > 0) {
    lines.push('', 'Top Heavy Calls (estimated returned tokens):');
    for (const call of summary.topHeavyCalls) {
      const legacy = call.measurement === 'legacy_mixed' ? ' [legacy]' : '';
      lines.push(
        `  - [${call.repo}] ${call.tool} (${call.target}): ~${call.returnedTokens} (baseline ~${call.baselineTokens}, ${call.durationMs}ms)${legacy}`,
      );
    }
  }

  return lines.join('\n');
}

const MAX_INFLATED_DISPLAY = 10;

export function formatStatsSuggestions(suggestions: StatsSuggestions): string {
  const { genericCommands, inflatedArtifacts, topHeavyCalls } = suggestions;
  const inflatedRows = inflatedArtifacts.slice(0, MAX_INFLATED_DISPLAY).map(
    (row) => `${row.id} [${basename(row.cwd)}] ${row.command} | ${row.raw_bytes} -> ${row.summary_bytes} bytes`,
  );
  if (inflatedArtifacts.length > MAX_INFLATED_DISPLAY) {
    inflatedRows.push(`... (+${inflatedArtifacts.length - MAX_INFLATED_DISPLAY} more)`);
  }
  const sections = [
    ['Top Generic Commands (summary bytes)', genericCommands.map(
      (row) => `${row.command} | ${row.summary_bytes} bytes across ${row.calls} artifacts`,
    )],
    ['Inflated Artifacts', inflatedRows],
    ['Top Heavy Calls (returned characters)', topHeavyCalls.map(
      (row) => `[${row.repo}] ${row.tool} (${row.target}) | ${row.returnedChars} characters`,
    )],
  ] as const;
  return sections.map(([title, rows]) =>
    [`${title}:`, ...(rows.length ? rows.map((row) => `  - ${row}`) : ['  (none)'])].join('\n'),
  ).join('\n\n');
}

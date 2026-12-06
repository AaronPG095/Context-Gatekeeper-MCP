import { execFileSync } from 'node:child_process';
import { normalizeRelPath, type SymbolStore } from '../store/symbols.js';
import { budgetRows, RESPONSE_CHAR_BUDGET } from './response-budget.js';

export interface RepoMapInput {
  path?: string;
  depth?: number;
  limit?: number;
  query?: string;
  maxSymbolsPerFile?: number;
  rootDir?: string;
}

function getRecentlyChangedFiles(rootDir: string | undefined): Set<string> {
  if (!rootDir) return new Set();
  try {
    const output = execFileSync(
      'git',
      ['log', '-n', '20', '--name-only', '--format=', '-z', '--relative'],
      { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 },
    );
    return new Set(output.split('\0').filter(Boolean));
  } catch {
    return new Set();
  }
}

export interface RepoMapResult {
  files_count: number;
  omitted_count: number;
  content: string;
}

/**
 * Returns a compact structural overview of indexed files and top-level
 * exported symbols (with line counts), or searches symbols via FTS5 when
 * `query` is provided.
 */
export function repoMap(
  store: SymbolStore,
  input: RepoMapInput = {},
): RepoMapResult {
  const limit = input.limit ?? 50;
  const prefix = input.path ? normalizeRelPath(input.path) : '';

  if (input.query && input.query.trim().length > 0) {
    const hits = store.searchSymbols(input.query, limit, prefix);
    if (hits.length === 0) {
      const message = `(no symbols matched "${input.query.trim()}")`;
      return {
        files_count: 0,
        omitted_count: 0,
        content: message.length <= RESPONSE_CHAR_BUDGET ? message : '(no symbols matched)',
      };
    }
    const lines = hits.map(
      (h) => `${h.rel_path}:L${h.start_line} [${h.kind}] ${h.qualified_name} — ${h.signature}`,
    );
    const { content, included } = budgetRows(
      lines, 0, (count) => `... (+${count} more hits; narrow query or path)`,
    );
    return {
      files_count: new Set(hits.slice(0, included).map((h) => h.rel_path)).size,
      omitted_count: hits.length - included,
      content,
    };
  }

  const maxDepth = input.depth;
  const maxSyms = input.maxSymbolsPerFile ?? 8;

  const filtered = store.getRepoMapEntries(prefix || undefined).filter((entry) => {
    if (maxDepth === undefined) return true;
    const relToPrefix = prefix
      ? entry.rel_path === prefix
        ? ''
        : entry.rel_path.slice(prefix.length + 1)
      : entry.rel_path;
    if (!relToPrefix) return true;
    const segments = relToPrefix.split('/').length - 1;
    return segments <= maxDepth;
  });

  if (filtered.length === 0) {
    return { files_count: 0, omitted_count: 0, content: '(no indexed files match)' };
  }

  let selected = filtered;
  let omittedCount = 0;
  if (filtered.length > limit) {
    const recent = getRecentlyChangedFiles(input.rootDir);
    // Recent changes count like two inbound references. Keep the existing
    // ordering as the tie-breaker, including when git history is unavailable.
    const score = (entry: (typeof filtered)[number]) =>
      entry.inbound_refs + (recent.has(entry.rel_path) ? 2 : 0);
    selected = [...filtered]
      .sort(
        (a, b) =>
          score(b) - score(a) ||
          b.inbound_refs - a.inbound_refs ||
          b.line_count - a.line_count ||
          a.rel_path.localeCompare(b.rel_path),
      )
      .slice(0, limit);
    omittedCount = filtered.length - selected.length;
  }

  const lines = selected.map((entry) => {
    const syms = entry.symbols
      .slice(0, maxSyms)
      .map((s) => `${s.kind} ${s.name}`);
    const more =
      entry.symbols.length > maxSyms ? `, +${entry.symbols.length - maxSyms} more` : '';
    const symText = syms.length > 0 ? `: ${syms.join(', ')}${more}` : '';
    return `${entry.rel_path} (${entry.line_count}L)${symText}`;
  });

  const { content, included } = budgetRows(
    lines,
    omittedCount,
    (count) => includedNotice(count, omittedCount),
  );
  return {
    files_count: included,
    omitted_count: filtered.length - included,
    content,
  };
}

function includedNotice(count: number, limitOmissions: number): string {
  const hint = count > limitOmissions ? 'narrow path or depth' : 'pass path or higher limit';
  return `... (+${count} more files; ${hint})`;
}

import { execFileSync } from 'node:child_process';
import { personalizedPageRank } from '../ast/pagerank.js';
import { createRelativeModuleResolver, isTypeScript } from '../ast/typescript-bindings.js';
import { normalizeRelPath, type SymbolStore } from '../store/symbols.js';
import { budgetRows, RESPONSE_CHAR_BUDGET } from './response-budget.js';

export interface RepoMapInput {
  path?: string;
  depth?: number;
  limit?: number;
  query?: string;
  focus_files?: string[];
  maxSymbolsPerFile?: number;
  rootDir?: string;
}

function gitPaths(rootDir: string, args: string[]): string[] {
  try {
    const output = execFileSync(
      'git', args,
      { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 },
    );
    return output.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

function getSeeds(input: RepoMapInput, files: ReadonlyMap<string, number>): Set<number> {
  const indexed = (paths: string[]) => new Set(paths.flatMap((path) => {
    const index = files.get(normalizeRelPath(path));
    return index === undefined ? [] : [index];
  }));
  if (input.focus_files !== undefined) return indexed(input.focus_files);
  if (!input.rootDir) return new Set();

  const changed = indexed([
    ...gitPaths(input.rootDir, ['ls-files', '--modified', '--others', '--exclude-standard', '-z']),
    ...gitPaths(input.rootDir, ['diff', '--cached', '--name-only', '--no-renames', '--relative', '-z']),
  ]);
  if (changed.size > 0) return changed;
  return indexed(gitPaths(input.rootDir, ['log', '-n', '20', '--name-only', '--format=', '-z', '--relative']));
}

function rankRepoMap(graph: ReturnType<SymbolStore['getRepoMapGraph']>, input: RepoMapInput) {
  const { files, symbols, references } = graph;
  const fileById = new Map(files.map((file, index) => [file.id, index]));
  const fileByPath = new Map(files.map((file, index) => [file.rel_path, index]));
  const symbolById = new Map(symbols.map((symbol, index) => [symbol.id, files.length + index]));
  const edges = Array.from({ length: files.length + symbols.length }, () => new Set<number>());
  const typedPaths = new Set(files.filter((file) => isTypeScript(file.lang)).map((file) => file.rel_path));
  const resolveModule = createRelativeModuleResolver(typedPaths, new Set(fileByPath.keys()));

  for (const [index, file] of files.entries()) {
    if (!file.imports) continue;
    for (const source of JSON.parse(file.imports) as string[]) {
      const paths = resolveModule(file.rel_path, source, file.lang === 'javascript');
      if (paths.length !== 1) continue;
      const target = fileByPath.get(paths[0])!;
      if (index !== target) edges[index].add(target);
    }
  }
  for (const { file_id, symbol_id } of references) {
    edges[fileById.get(file_id)!].add(symbolById.get(symbol_id)!);
  }
  // A referenced declaration passes its rank on to the file that contains it.
  for (const [index, symbol] of symbols.entries()) {
    edges[files.length + index].add(fileById.get(symbol.file_id)!);
  }

  const focused = getSeeds(input, fileByPath);
  const seeds = focused.size > 0 ? focused : new Set(fileById.values());
  const scores = personalizedPageRank(
    edges.map((neighbors) => [...neighbors].sort((a, b) => a - b)),
    seeds,
  );
  const byRank = (a: number, b: number) => scores[b] - scores[a] || a - b;
  const byFile = files.map(() => [] as number[]);
  for (const [index, symbol] of symbols.entries()) {
    if (symbol.parent_id === null) byFile[fileById.get(symbol.file_id)!].push(files.length + index);
  }
  return [...fileById.values()].sort(byRank).map((index) => {
    const top = byFile[index];
    const exported = top.filter((node) => symbols[node - files.length].is_exported === 1);
    return {
      ...files[index],
      symbols: (exported.length ? exported : top).sort(byRank).map((node) => symbols[node - files.length]),
    };
  });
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

  const graph = store.getRepoMapGraph();
  const filtered = rankRepoMap(graph, input).filter((entry) => {
    if (prefix && entry.rel_path !== prefix && !entry.rel_path.startsWith(`${prefix}/`)) return false;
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

  const selected = filtered.slice(0, limit);
  const omittedCount = filtered.length - selected.length;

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

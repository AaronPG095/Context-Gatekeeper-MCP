import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { AST_INDEX_VERSION, normalizeRelPath, type SymbolStore, type UpsertFileIndexInput } from '../store/symbols.js';
import { extractFileAst, extractMarkdown, extractPowerShell, extractXaml } from './extract.js';
import { detectLanguage, getParserForLang, type SupportedLang } from './parser.js';
import type { ScipSnapshot } from './scip-import.js';
import type Parser from 'web-tree-sitter';

export interface IndexStats {
  indexed: number;
  skipped: number;
  pruned: number;
  totalFiles: number;
}

export const DEFAULT_IGNORED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'bin',
  'obj',
  '.contextplane',
  '.context-gatekeeper',
  '.worktrees',
  'coverage',
]);

interface GitignoreRule {
  dirOnly: boolean;
  regex: RegExp;
}

function compileGitignore(rootDir: string): GitignoreRule[] {
  const giPath = join(rootDir, '.gitignore');
  if (!existsSync(giPath)) return [];
  const raw = readFileSync(giPath, 'utf8');
  const rules: GitignoreRule[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
    const dirOnly = trimmed.endsWith('/');
    let pat = dirOnly ? trimmed.slice(0, -1) : trimmed;
    const anchored = pat.startsWith('/');
    if (anchored) pat = pat.slice(1);

    const escaped = pat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*');

    const regex = anchored
      ? new RegExp(`^${escaped}(?:/.*)?$`)
      : new RegExp(`(?:^|/)${escaped}(?:/.*)?$`);

    rules.push({ dirOnly, regex });
  }
  return rules;
}

function isIgnored(relPath: string, isDir: boolean, rules: GitignoreRule[]): boolean {
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.regex.test(relPath)) return true;
  }
  return false;
}

interface SourcePath {
  relPath: string;
  lang: SupportedLang;
}

function goImportPath(rootDir: string, relPath: string, modules: Map<string, string | undefined>): string | undefined {
  const parts = relPath.split('/').slice(0, -1);
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const directory = parts.slice(0, depth).join('/');
    if (!modules.has(directory)) {
      const manifest = join(rootDir, directory, 'go.mod');
      const stat = lstatSync(manifest, { throwIfNoEntry: false });
      const text = stat?.isFile() ? readFileSync(manifest, 'utf8') : '';
      const module = /^\s*module[ \t]+(?:"([^"\s]+)"|([^\s"]+))/m.exec(text);
      modules.set(directory, module ? module[1] ?? module[2] : stat ? '' : undefined);
    }
    const module = modules.get(directory);
    if (module !== undefined) return module ? [module, ...parts.slice(depth)].join('/') : undefined;
  }
}

function* walkSources(rootDir: string, dir: string, rules: GitignoreRule[]): Generator<SourcePath> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    const relPath = normalizeRelPath(relative(rootDir, fullPath));
    if (entry.isDirectory()) {
      if (!DEFAULT_IGNORED_DIRS.has(entry.name) && !isIgnored(relPath, true, rules)) {
        yield* walkSources(rootDir, fullPath, rules);
      }
    } else if (entry.isFile() && !isIgnored(relPath, false, rules)) {
      const lang = detectLanguage(entry.name);
      if (lang) yield { relPath, lang };
    }
  }
}

/** Index supported files as one snapshot, reusing ASTs for unchanged content. */
export async function indexWorkspace(
  store: SymbolStore, rootDir: string, parsers?: Map<SupportedLang, Parser>, scip?: ScipSnapshot,
): Promise<IndexStats> {
  return refreshIndex(store, rootDir, walkSources(rootDir, rootDir, compileGitignore(rootDir)),
    true, undefined, parsers, scip);
}

/** Reconcile one watcher path, including a moved/removed directory, against the current filesystem. */
export async function indexWatchedPath(
  store: SymbolStore, rootDir: string, relPath: string, parsers: Map<SupportedLang, Parser>,
  verifyCasing = true,
): Promise<void> {
  const file = normalizeRelPath(relPath);
  if (!file || normalizeRelPath(relative(rootDir, resolve(rootDir, file))) !== file || file.startsWith('../') || file === '..') return;

  const rules = compileGitignore(rootDir);
  const parts = file.split('/');
  let current = rootDir;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    const isDir = info?.isDirectory() ?? false;
    const path = parts.slice(0, index + 1).join('/');
    if (!info || info.isSymbolicLink() || (isDir && DEFAULT_IGNORED_DIRS.has(part)) || isIgnored(path, isDir, rules)) {
      await refreshIndex(store, rootDir, [], true, file, parsers);
      return;
    }
    if (index < parts.length - 1) {
      if (!isDir) {
        await refreshIndex(store, rootDir, [], true, file, parsers);
        return;
      }
      continue;
    }
    if (verifyCasing && process.platform === 'win32') {
      const actual = normalizeRelPath(relative(realpathSync.native(rootDir), realpathSync.native(current)));
      if (actual !== file) {
        await refreshIndex(store, rootDir, [], true, file, parsers);
        if (actual.toLowerCase() === file.toLowerCase()) {
          await indexWatchedPath(store, rootDir, actual, parsers, false);
        }
        return;
      }
    }
    const lang = info.isFile() ? detectLanguage(file) : undefined;
    const paths = isDir ? walkSources(rootDir, current, rules) : lang ? [{ relPath: file, lang }] : [];
    await refreshIndex(store, rootDir, paths, true, file, parsers);
  }
}

/** Refresh one previously indexed file without pruning or scanning its neighbors. */
export async function indexFile(store: SymbolStore, rootDir: string, relPath: string): Promise<void> {
  const file = normalizeRelPath(relPath);
  const rootedPath = normalizeRelPath(relative(rootDir, resolve(rootDir, file)));
  const lang = detectLanguage(file);
  if (!lang || rootedPath !== file || rootedPath.startsWith('../') || !store.getFileMeta(file)) {
    throw new Error(`Cannot refresh "${file}".`);
  }
  let current = rootDir;
  for (const component of file.split('/')) {
    current = join(current, component);
    if (lstatSync(current).isSymbolicLink()) throw new Error(`Cannot refresh symlink "${file}".`);
  }
  await refreshIndex(store, rootDir, [{ relPath: file, lang }], false);
}

async function refreshIndex(
  store: SymbolStore,
  rootDir: string,
  paths: Iterable<SourcePath>,
  prune: boolean,
  subtree?: string,
  cachedParsers?: Map<SupportedLang, Parser>,
  scip?: ScipSnapshot,
): Promise<IndexStats> {
  const generation = store.getGeneration();
  const scipOnly = new Map(store.listScipOnlyFiles().map(({ rel_path, sha256 }) => [rel_path, sha256]));
  const seenPaths = new Set<string>();
  const parsers = cachedParsers ?? new Map<SupportedLang, Parser>();
  const files: UpsertFileIndexInput[] = [];
  const mtimes: Array<{ relPath: string; mtimeMs: number }> = [];
  const goModules = new Map<string, string | undefined>();
  let skipped = 0;

  const getCachedParser = async (lang: SupportedLang): Promise<Parser> => {
    let p = parsers.get(lang);
    if (!p) {
      p = await getParserForLang(lang);
      parsers.set(lang, p);
    }
    return p;
  };

  try {
    for (const { relPath, lang } of paths) {
      seenPaths.add(relPath);
      const fullPath = join(rootDir, relPath);
      const mtimeMs = Math.trunc(statSync(fullPath).mtimeMs);
      const existing = store.getFileMeta(relPath);
      const raw = readFileSync(fullPath);
      const sha256 = createHash('sha256').update(raw).digest('hex');
      const importPath = lang === 'go' ? goImportPath(rootDir, relPath, goModules) : undefined;
      if (!scipOnly.has(relPath) && existing?.ast_version === AST_INDEX_VERSION && existing.sha256 === sha256 &&
        (existing.binding_import_path ?? undefined) === importPath) {
        if (existing.mtime_ms !== mtimeMs) mtimes.push({ relPath, mtimeMs });
        skipped += 1;
        continue;
      }

      const source = raw.toString('utf8');
      let extracted;
      switch (lang) {
        case 'markdown':
          extracted = extractMarkdown(source);
          break;
        case 'powershell':
          extracted = extractPowerShell(source);
          break;
        case 'xaml':
          extracted = extractXaml(source);
          break;
        default:
          extracted = extractFileAst(lang, source, await getCachedParser(lang));
      }

      if (extracted.bindings && 'entries' in extracted.bindings && importPath) extracted.bindings.importPath = importPath;
      files.push({
        relPath,
        lang,
        sha256,
        mtimeMs,
        lineCount: extracted.lineCount,
        symbols: extracted.symbols,
        refs: extracted.refs,
        bindings: extracted.bindings,
      });
    }
  } finally {
    if (!cachedParsers) {
      for (const p of parsers.values()) p.delete();
    }
  }
  if (prune && scipOnly.size) {
    const root = realpathSync.native(rootDir);
    for (const [path, sha256] of scipOnly) {
      if (seenPaths.has(path) || (subtree && path !== subtree && !path.startsWith(`${subtree}/`))) continue;
      const full = join(root, path);
      if (lstatSync(full, { throwIfNoEntry: false })?.isFile() && realpathSync.native(full) === full &&
          createHash('sha256').update(readFileSync(full)).digest('hex') === sha256) {
        seenPaths.add(path);
      }
    }
  }
  const writeScip = scip ? (await import('./scip-import.js')).writeScipSnapshot : undefined;
  const pruned = store.commitSnapshot(generation, {
    files, mtimes, seenPaths: prune ? seenPaths : undefined, subtree,
    scip: writeScip && scip ? (db, version) => writeScip(db, scip, version) : undefined,
  });
  return { indexed: files.length, skipped, pruned, totalFiles: seenPaths.size };
}

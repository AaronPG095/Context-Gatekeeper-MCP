import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createRelativeModuleResolver, createTypeScriptResolver, type IndexedModule, type TypeScriptTarget,
} from '../ast/typescript-bindings.js';
import { getDefaultDbPath } from './db.js';
import type { SymbolImpact } from './symbols.js';

interface Repo { root: string; package?: string; entry?: string }

function readJson(path: string) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

export function loadWorkspace(rootDir: string): Repo[] {
  const root = resolve(rootDir);
  const path = join(root, '.contextplane', 'workspace.json');
  const config = readJson(path);
  if (config === undefined) return [];
  if (!Array.isArray(config?.repos)) throw new Error(path + ' requires a repos array');
  const repos = new Map<string, Repo>();
  for (const item of config.repos) {
    const repo = typeof item === 'string' ? { root: item } : item;
    if (typeof repo?.root !== 'string' || !repo.root.trim() ||
        (repo.package !== undefined && (typeof repo.package !== 'string' || !/^(@[^/ \s]+\/)?[^/ \s]+$/.test(repo.package))) ||
        (repo.entry !== undefined && (typeof repo.entry !== 'string' || !repo.entry.trim()))) {
      throw new Error(path + ' requires repo roots with optional package and entry strings');
    }
    const dir = resolve(root, repo.root);
    if (dir !== root && resolve(dir, '..') !== resolve(root, '..')) {
      throw new Error(path + ' expects sibling repositories');
    }
    if (repos.has(dir)) throw new Error(path + ' contains duplicate root ' + dir);
    repos.set(dir, { ...repo, root: dir });
  }
  if (!repos.has(root)) repos.set(root, { root });
  return [...repos.values()];
}

type Location = { rel_path: string; qualified_name: string; start_line: number };
type Call = { caller: number | null; file: string };
type Reference = Call & { binding: TypeScriptTarget };
const slash = (path: string) => path.replaceAll('\\', '/');

// Keep SQLite ids local to each snapshot. Assign dense workspace ids only for this query.
function snapshot(db: DatabaseSync, repo: Repo, root: string, offset: number) {
  const files = db.prepare("SELECT rel_path, ts_exports FROM files WHERE lang IN ('typescript','tsx','javascript')").all();
  const modules = new Map<string, { exports: IndexedModule['exports']; declarations: Map<number, number> }>();
  const path = (file: string) => slash(join(repo.root, file));
  for (const file of files) {
    if (file.ts_exports) modules.set(path(String(file.rel_path)), {
      exports: JSON.parse(String(file.ts_exports)), declarations: new Map(),
    });
  }
  const locations: Location[] = [];
  const ids = new Map<number, number>();
  for (const row of db.prepare('SELECT s.id, f.rel_path, s.qualified_name, s.start_line, s.ts_name_offset FROM symbols s JOIN files f ON f.id=s.file_id').all()) {
    const file = path(String(row.rel_path));
    const id = offset + locations.length;
    ids.set(Number(row.id), id);
    locations.push({ rel_path: slash(relative(root, file)), qualified_name: String(row.qualified_name), start_line: Number(row.start_line) });
    if (row.ts_name_offset !== null) modules.get(file)?.declarations.set(Number(row.ts_name_offset), id);
  }
  const calls = db.prepare('SELECT c.callee_symbol_id, c.caller_symbol_id, f.rel_path FROM symbol_calls c JOIN symbol_refs r ON r.id=c.ref_id JOIN files f ON f.id=r.file_id').all();
  const refs = db.prepare(`
    SELECT f.rel_path, r.ts_binding, (
      SELECT s.id FROM symbols s
      WHERE s.file_id=r.file_id AND s.kind IN ('function','method','constructor','property')
        AND s.ts_start_offset <= r.call_offset AND r.call_offset < s.ts_end_offset
      ORDER BY s.ts_end_offset - s.ts_start_offset, s.id LIMIT 1
    ) AS caller_symbol_id
    FROM effective_symbol_refs r JOIN files f ON f.id=r.file_id
    WHERE r.call_offset IS NOT NULL AND r.target_symbol_id IS NULL
      AND f.lang IN ('typescript','tsx','javascript') AND substr(r.ts_binding,1,1)='{'
  `).all();
  const call = (row: typeof calls[number]): Call => ({
    caller: row.caller_symbol_id === null ? null : ids.get(Number(row.caller_symbol_id))!,
    file: path(String(row.rel_path)),
  });
  let manifest;
  try { manifest = readJson(join(repo.root, 'package.json')); } catch { /* Optional metadata */ }
  const name = repo.package ?? manifest?.name;
  const entry = repo.entry ?? manifest?.source ?? manifest?.module ?? manifest?.main;
  return {
    repo, name, entry, ids, locations, modules,
    edges: calls.map(row => ({ ...call(row), target: ids.get(Number(row.callee_symbol_id))! })),
    refs: refs.map((row): Reference => ({ ...call(row), binding: JSON.parse(String(row.ts_binding)) })),
  };
}

export function federatedImpact(
  db: DatabaseSync, rootDir: string, target: number, isTest: (file: string) => boolean,
): SymbolImpact | undefined {
  const root = resolve(rootDir);
  const repos = loadWorkspace(root);
  if (repos.length < 2) return;
  const snapshots: ReturnType<typeof snapshot>[] = [];
  let offset = 0;
  for (const repo of repos) {
    if (repo.root === root) continue;
    let sibling;
    try {
      sibling = new DatabaseSync(getDefaultDbPath(repo.root), { readOnly: true });
      sibling.exec('BEGIN');
      const data = snapshot(sibling, repo, root, offset);
      if (!data.locations.length && !data.modules.size) continue;
      snapshots.push(data);
      offset += data.locations.length;
    } catch {
      // Missing, unindexed or incompatible siblings cannot contribute edges.
    } finally {
      sibling?.close();
    }
  }
  if (!snapshots.length) return;
  const local = snapshot(db, repos.find(repo => repo.root === root)!, root, offset);
  snapshots.push(local);
  const locations = snapshots.flatMap(data => data.locations);
  const modules = new Map(snapshots.flatMap(data => [...data.modules]));
  const paths = new Set(modules.keys());
  const candidates = createRelativeModuleResolver(paths, paths);
  const resolveTarget = createTypeScriptResolver(modules, paths, (from, source) => {
    if (source.startsWith('.')) return candidates(from, source);
    const parts = source.split('/');
    const name = parts.splice(0, source.startsWith('@') ? 2 : 1).join('/');
    const matches = snapshots.filter(data => data.name === name);
    if (matches.length !== 1 || parts.includes('..')) return [];
    const { repo, entry } = matches[0];
    const base = slash(join(repo.root, 'package.json'));
    const subpath = parts.join('/');
    const options = subpath ? [subpath, 'src/' + subpath] : [entry, 'src/index', 'index'];
    for (const option of options) {
      if (typeof option !== 'string' || option.includes('..')) continue;
      const found = candidates(base, './' + option);
      if (found.length) return found;
    }
    return [];
  });

  const incoming = new Map<number, Call[]>();
  function add(id: number, call: Call) {
    const list = incoming.get(id) ?? [];
    list.push(call);
    incoming.set(id, list);
  }
  for (const data of snapshots) {
    for (const edge of data.edges) add(edge.target, edge);
    for (const ref of data.refs) {
      const id = resolveTarget(ref.file, ref.binding);
      if (id !== null) add(id, ref);
    }
  }

  const callers: SymbolImpact['callers'] = [];
  const tests = new Set<string>();
  let frontier = [local.ids.get(target)!];
  const seen = new Set(frontier);
  for (let depth = 1; depth <= 2; depth++) {
    const next = [];
    for (const id of frontier) {
      for (const { caller, file } of incoming.get(id) ?? []) {
        if (caller !== null && seen.has(caller)) continue;
        const rel = slash(relative(root, file));
        if (isTest(rel)) tests.add(rel);
        if (caller === null) continue;
        seen.add(caller);
        next.push(caller);
        callers.push({ ...locations[caller], depth });
      }
    }
    frontier = next;
  }
  callers.sort((a, b) => a.depth - b.depth || a.rel_path.localeCompare(b.rel_path) ||
    a.start_line - b.start_line || a.qualified_name.localeCompare(b.qualified_name));
  return { callers, tests: [...tests].sort() };
}

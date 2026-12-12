import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface History {
  head: string;
  commits: Map<string, string[]>;
}

// Run outside the SQLite write lock. Pin the log to the observed revision.
export function historyDelta(db: DatabaseSync, root: string): History | undefined {
  const previous = db.prepare("SELECT value FROM meta WHERE key = 'git_head'").get()?.value;
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', timeout: 2000, maxBuffer: 2 * 1024 * 1024,
    windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const commits = new Map<string, string[]>();
  try {
    const head = git('rev-parse', '--verify', 'HEAD').trim();
    if (head === previous) return;
    const log = git('log', '--max-count=100', '--no-renames', '--no-ext-diff',
      '--relative', '--name-only', '-z', '--format=%x00%x00%H', head, '--');
    // Double NUL cannot occur inside a path. Git prefixes the first name with LF.
    for (const record of log.split(/\0{2,}/).slice(1)) {
      const [revision, ...paths] = record.split('\0');
      if (paths.length) paths[0] = paths[0].replace(/^\n/, '');
      commits.set(revision, paths.filter(Boolean));
    }
    return { head, commits };
  } catch {
    // Missing Git, unborn HEAD, timeout or excessive output. Retry on next refresh.
    return previous ? { head: '', commits: new Map() } : undefined;
  }
}

export function writeHistory(db: DatabaseSync, history: History): void {
  const known = new Set(db.prepare('SELECT DISTINCT revision FROM git_changes').all()
    .map(row => String(row.revision)));
  const remove = db.prepare('DELETE FROM git_changes WHERE revision = ?');
  for (const revision of known) if (!history.commits.has(revision)) remove.run(revision);
  const insert = db.prepare('INSERT OR IGNORE INTO git_changes VALUES (?, ?, ?)');
  for (const [revision, paths] of history.commits) {
    if (known.has(revision)) continue;
    // Bulk changes count toward churn but are weak evidence of coupling.
    for (const path of paths) insert.run(path, revision, Number(paths.length <= 40));
  }
  db.prepare("INSERT OR REPLACE INTO meta VALUES ('git_head', ?)").run(history.head);
}

export function temporalRisk(db: DatabaseSync, path: string) {
  const churn = Number(db.prepare('SELECT count(*) AS n FROM git_changes WHERE path = ?').get(path)?.n);
  const coupled = db.prepare(`
    SELECT b.path, count(*) AS changes FROM git_changes a
    JOIN git_changes b ON b.revision = a.revision AND b.couple = 1
    JOIN files f ON f.rel_path = b.path
    WHERE a.path = ? AND b.path <> a.path AND a.couple = 1
    GROUP BY b.path HAVING count(*) >= 2 ORDER BY changes DESC, b.path LIMIT 1
  `).get(path) as { path: string; changes: number } | undefined;
  return { churn, coupled };
}

export function writeMemory(db: DatabaseSync, id: number, path: string, source: string): void {
  db.prepare('DELETE FROM memory_links WHERE document = ?').run(id);
  const context = /(^|\/)CONTEXT\.md$/i.test(path);
  const lessons = path === 'docs/lessons.md';
  if (!context && !lessons && !/^docs\/adr\/.+\.md$/i.test(path)) return;
  const number = posix.basename(path).match(/^(?:adr[-_ ]?)?(\d{1,8})/i)?.[1]
    ?? source.match(/^#+\s+ADR[- ](\d{1,8})\b/im)?.[1];
  const tag = context ? 'context' : lessons ? 'lessons' : number ? 'ADR-' + number.padStart(3, '0') : 'ADR';
  const insert = db.prepare('INSERT OR IGNORE INTO memory_links VALUES (?, ?, ?)');
  // Keep just reference keys. Resolve against live names so new files and symbols
  // can match unchanged documents without rewriting their links.
  for (const match of source.matchAll(/[\w$@./-]+(?:#\w[\w$.]*)?/g)) {
    const key = match[0].replace(/[.,]+$/, '');
    if (!key || key.length > 512) continue;
    const target = /^\.\.?\//.test(key) ? posix.join(posix.dirname(path), key) : key.replace(/^\//, '');
    if (target.includes('.') || target.includes('#') || source[match.index - 1] === '`') {
      insert.run(target, id, tag);
    }
  }
}

export function memoryTags(db: DatabaseSync, path: string, symbol?: string): string {
  const { churn, coupled } = temporalRisk(db, path);
  const tags: string[] = [];
  if (churn >= 5) tags.push('churn:high');
  else if (churn >= 2) tags.push('churn:medium');
  if (coupled) tags.push('coupled:' + coupled.changes);
  const docs = db.prepare(`
    SELECT DISTINCT tag FROM memory_links
    WHERE target = ? OR target IN (
      SELECT qualified_name FROM symbols WHERE file_id = (SELECT id FROM files WHERE rel_path = ?)
        AND (? IS NULL OR qualified_name = ?)
      UNION ALL
      SELECT ? || '#' || qualified_name FROM symbols WHERE file_id = (SELECT id FROM files WHERE rel_path = ?)
        AND (? IS NULL OR qualified_name = ?)
    )
    ORDER BY tag LIMIT 4
  `).all(path, path, symbol ?? null, symbol ?? null, path, path, symbol ?? null, symbol ?? null);
  for (const row of docs) tags.push(String(row.tag));
  return tags.map(tag => ' [' + tag + ']').join('');
}

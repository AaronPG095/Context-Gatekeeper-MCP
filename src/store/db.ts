import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { OutputLine } from './artifacts.js';

export const DEFAULT_DB_REL_PATH = join('.context-gatekeeper', 'index.db');

/**
 * Resolves the ContextPlane cache override, falling back to the legacy variable
 * and then the existing OS user cache directory.
 */
export function getCacheDir(): string {
  const override = process.env.CONTEXTPLANE_CACHE_DIR?.trim() || process.env.CGK_CACHE_DIR?.trim();
  if (override) return resolve(override);
  const cacheBase =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(cacheBase, 'context-gatekeeper');
}

/**
 * Computes a deterministic OS user-cache SQLite path for `rootDir` so target
 * repositories never get untracked cache files.
 */
export function getDefaultDbPath(rootDir: string = process.cwd()): string {
  const normRoot = resolve(rootDir);
  const key = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
  return join(getCacheDir(), `${hash}.db`);
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  cwd TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  raw_bytes INTEGER NOT NULL,
  raw_chars INTEGER,
  raw_lines INTEGER NOT NULL,
  summary_bytes INTEGER NOT NULL,
  summary_text TEXT NOT NULL DEFAULT '',
  rule TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artifacts_created_at ON artifacts(created_at);
CREATE INDEX IF NOT EXISTS idx_artifacts_cmd_cwd ON artifacts(command, cwd, created_at DESC);

CREATE TABLE IF NOT EXISTS artifact_previews (
  artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id) ON DELETE CASCADE,
  text BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS artifact_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  stream TEXT NOT NULL,
  text TEXT NOT NULL,
  UNIQUE(artifact_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_artifact_lines_art_line ON artifact_lines(artifact_id, line_no);

CREATE VIRTUAL TABLE IF NOT EXISTS artifact_lines_fts USING fts5(
  text,
  artifact_id UNINDEXED,
  line_no UNINDEXED,
  content='artifact_lines',
  content_rowid='id',
  tokenize='unicode61 tokenchars ''_.-/'''
);

CREATE TRIGGER IF NOT EXISTS artifact_lines_ai AFTER INSERT ON artifact_lines BEGIN
  INSERT INTO artifact_lines_fts(rowid, text, artifact_id, line_no)
  VALUES (new.id, new.text, new.artifact_id, new.line_no);
END;

CREATE TRIGGER IF NOT EXISTS artifact_lines_ad AFTER DELETE ON artifact_lines BEGIN
  INSERT INTO artifact_lines_fts(artifact_lines_fts, rowid, text, artifact_id, line_no)
  VALUES ('delete', old.id, old.text, old.artifact_id, old.line_no);
END;

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rel_path TEXT UNIQUE NOT NULL,
  lang TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL,
  line_count INTEGER NOT NULL,
  indexed_at INTEGER NOT NULL,
  ast_version INTEGER NOT NULL DEFAULT 0,
  ts_exports TEXT
);

CREATE TABLE IF NOT EXISTS symbols (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  qualified_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  signature TEXT NOT NULL,
  docstring TEXT NOT NULL DEFAULT '',
  is_exported INTEGER NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  parent_id INTEGER REFERENCES symbols(id) ON DELETE CASCADE,
  ts_name_offset INTEGER,
  ts_start_offset INTEGER,
  ts_end_offset INTEGER
);

CREATE INDEX IF NOT EXISTS idx_symbols_file_line ON symbols(file_id, start_line);
CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);

CREATE TABLE IF NOT EXISTS symbol_refs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  symbol_name TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  col_no INTEGER NOT NULL,
  snippet TEXT NOT NULL,
  scoped_only INTEGER NOT NULL DEFAULT 0,
  ts_binding TEXT,
  ts_offset INTEGER,
  call_offset INTEGER,
  target_symbol_id INTEGER REFERENCES symbols(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_symbol_refs_name ON symbol_refs(symbol_name);

CREATE TABLE IF NOT EXISTS symbol_calls (
  ref_id INTEGER PRIMARY KEY REFERENCES symbol_refs(id) ON DELETE CASCADE,
  caller_symbol_id INTEGER REFERENCES symbols(id) ON DELETE CASCADE,
  callee_symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_symbol_calls_caller ON symbol_calls(caller_symbol_id);
CREATE INDEX IF NOT EXISTS idx_symbol_calls_callee ON symbol_calls(callee_symbol_id, caller_symbol_id);

CREATE TABLE IF NOT EXISTS scip_files (
  file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS scip_symbols (
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  scip_id TEXT NOT NULL,
  symbol_id INTEGER REFERENCES symbols(id) ON DELETE CASCADE,
  added INTEGER NOT NULL,
  PRIMARY KEY (file_id, scip_id)
);
CREATE TABLE IF NOT EXISTS scip_relationships (
  file_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  reference INTEGER NOT NULL,
  implementation INTEGER NOT NULL,
  type_definition INTEGER NOT NULL,
  definition INTEGER NOT NULL,
  PRIMARY KEY (file_id, source, target),
  FOREIGN KEY (file_id, source) REFERENCES scip_symbols(file_id, scip_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_scip_symbols_symbol ON scip_symbols(symbol_id);
CREATE TABLE IF NOT EXISTS scip_overrides (
  ast_ref_id INTEGER NOT NULL REFERENCES symbol_refs(id) ON DELETE CASCADE,
  scip_ref_id INTEGER NOT NULL REFERENCES symbol_refs(id) ON DELETE CASCADE,
  PRIMARY KEY (ast_ref_id, scip_ref_id)
);
CREATE INDEX IF NOT EXISTS idx_scip_overrides_scip_ref ON scip_overrides(scip_ref_id);
CREATE TABLE IF NOT EXISTS lsp_targets (
  ref_id INTEGER PRIMARY KEY REFERENCES symbol_refs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('ast_generation', '0');

CREATE TABLE IF NOT EXISTS git_changes (
  path TEXT NOT NULL,
  revision TEXT NOT NULL,
  couple INTEGER NOT NULL,
  PRIMARY KEY(path, revision)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS git_revision ON git_changes(revision) WHERE couple = 1;

CREATE TABLE IF NOT EXISTS memory_links (
  target TEXT NOT NULL,
  document INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY(target, document, tag)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS memory_document ON memory_links(document);

CREATE TABLE IF NOT EXISTS tool_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool TEXT NOT NULL,
  target TEXT NOT NULL,
  baseline_chars INTEGER NOT NULL,
  returned_chars INTEGER NOT NULL,
  measurement TEXT NOT NULL DEFAULT 'legacy_mixed',
  artifact_id TEXT,
  rule TEXT,
  duration_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tool_events_created_at ON tool_events(created_at);
CREATE INDEX IF NOT EXISTS idx_tool_events_tool_target ON tool_events(tool, target);
`;

const SYMBOL_SEARCH_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS symbols_fts USING fts5(
  name,
  qualified_name,
  signature,
  docstring,
  content='symbols',
  content_rowid='id',
  tokenize='unicode61 tokenchars ''_.-/'''
);

CREATE TRIGGER IF NOT EXISTS symbols_ai AFTER INSERT ON symbols BEGIN
  INSERT INTO symbols_fts(rowid, name, qualified_name, signature, docstring)
  VALUES (new.id, new.name, new.qualified_name, new.signature, new.docstring);
END;

CREATE TRIGGER IF NOT EXISTS symbols_ad AFTER DELETE ON symbols BEGIN
  INSERT INTO symbols_fts(symbols_fts, rowid, name, qualified_name, signature, docstring)
  VALUES ('delete', old.id, old.name, old.qualified_name, old.signature, old.docstring);
END;
`;

/** Multi-row inserts also batch the FTS5 writes performed by artifact_lines_ai. */
export function insertArtifactLines(db: DatabaseSync, artifactId: string, lines: Iterable<OutputLine>): void {
  const maxRows = 128;
  const maxChars = 256 * 1024;
  let batchStatement: StatementSync | undefined;
  let values: SQLInputValue[] = [];
  let chars = 0;
  let lineNo = 0;

  const flush = () => {
    const rows = values.length / 4;
    if (!rows) return;
    const prepare = () => db.prepare(
      `INSERT INTO artifact_lines (artifact_id, line_no, stream, text)
       VALUES ${Array<string>(rows).fill('(?, ?, ?, ?)').join(', ')}`,
    );
    const statement = rows === maxRows ? (batchStatement ??= prepare()) : prepare();
    statement.run(...values);
    values = [];
    chars = 0;
  };

  for (const line of lines) {
    if (chars + line.text.length > maxChars) flush();
    values.push(artifactId, ++lineNo, line.stream, line.text);
    chars += line.text.length;
    if (values.length === maxRows * 4) flush();
  }
  flush();
}

/**
 * Opens (and initializes if needed) the ContextPlane SQLite database
 * using Node's built-in `node:sqlite` (`DatabaseSync`) with FTS5 enabled.
 */
export function withTransaction<T>(db: DatabaseSync, mode: 'read' | 'write', run: () => T): T {
  const isWrite = mode === 'write';
  db.exec(isWrite ? 'BEGIN IMMEDIATE' : 'SAVEPOINT ast_read');
  try {
    const result = run();
    db.exec(isWrite ? 'COMMIT' : 'RELEASE ast_read');
    return result;
  } catch (error) {
    // SQLite can already have rolled back after an I/O error or RAISE(ROLLBACK).
    if (db.isTransaction !== false) {
      try {
        db.exec(isWrite ? 'ROLLBACK' : 'ROLLBACK TO ast_read; RELEASE ast_read');
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], String(error));
      }
    }
    throw error;
  }
}

export function openDatabase(dbPath: string = getDefaultDbPath()): DatabaseSync {
  const isMemory = dbPath === ':memory:' || dbPath.startsWith('file::memory:');
  if (!isMemory) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  const hasColumn = (table: string, column: string) =>
    db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);

  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(SCHEMA_SQL);
    if (!hasColumn('artifacts', 'summary_text')) {
      db.exec("ALTER TABLE artifacts ADD COLUMN summary_text TEXT NOT NULL DEFAULT '';");
    }
    if (!hasColumn('artifacts', 'rule')) {
      db.exec('ALTER TABLE artifacts ADD COLUMN rule TEXT;');
    }
    if (!hasColumn('artifacts', 'raw_chars')) {
      db.exec('ALTER TABLE artifacts ADD COLUMN raw_chars INTEGER;');
    }
    if (!hasColumn('tool_events', 'measurement')) {
      db.exec("ALTER TABLE tool_events ADD COLUMN measurement TEXT NOT NULL DEFAULT 'legacy_mixed';");
    }
    if (!hasColumn('tool_events', 'artifact_id')) {
      db.exec('ALTER TABLE tool_events ADD COLUMN artifact_id TEXT;');
    }
    if (!hasColumn('tool_events', 'rule')) {
      db.exec('ALTER TABLE tool_events ADD COLUMN rule TEXT;');
    }
    if (!hasColumn('tool_events', 'session_id')) {
      db.exec('ALTER TABLE tool_events ADD COLUMN session_id TEXT;');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_tool_events_session ON tool_events(session_id, created_at) WHERE session_id IS NOT NULL;');
    if (!hasColumn('files', 'ast_version')) {
      db.exec('ALTER TABLE files ADD COLUMN ast_version INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasColumn('symbols', 'docstring')) {
      db.exec("ALTER TABLE symbols ADD COLUMN docstring TEXT NOT NULL DEFAULT '';");
    }
    if (!hasColumn('files', 'ts_exports')) {
      db.exec('ALTER TABLE files ADD COLUMN ts_exports TEXT;');
    }
    if (!hasColumn('symbols', 'ts_name_offset')) {
      db.exec(`
        ALTER TABLE symbols ADD COLUMN ts_name_offset INTEGER;
        ALTER TABLE symbols ADD COLUMN ts_start_offset INTEGER;
        ALTER TABLE symbols ADD COLUMN ts_end_offset INTEGER;
      `);
    }
    if (!hasColumn('symbol_refs', 'ts_binding')) {
      db.exec(`
        ALTER TABLE symbol_refs ADD COLUMN scoped_only INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE symbol_refs ADD COLUMN ts_binding TEXT;
        ALTER TABLE symbol_refs ADD COLUMN ts_offset INTEGER;
        ALTER TABLE symbol_refs ADD COLUMN target_symbol_id INTEGER REFERENCES symbols(id) ON DELETE SET NULL;
      `);
    }
    if (!hasColumn('symbol_refs', 'call_offset')) {
      db.exec('ALTER TABLE symbol_refs ADD COLUMN call_offset INTEGER;');
    }
    if (!hasColumn('symbol_refs', 'callee_col')) {
      db.exec('ALTER TABLE symbol_refs ADD COLUMN callee_col INTEGER;');
    }
    db.exec(`
      CREATE VIEW IF NOT EXISTS effective_symbol_refs AS
        SELECT r.* FROM symbol_refs r
        WHERE NOT EXISTS (
          SELECT 1 FROM scip_overrides o JOIN symbol_refs compiler ON compiler.id = o.scip_ref_id
          WHERE o.ast_ref_id = r.id AND compiler.target_symbol_id IS NOT NULL
        );
      CREATE INDEX IF NOT EXISTS idx_symbol_refs_target ON symbol_refs(target_symbol_id);
      CREATE INDEX IF NOT EXISTS idx_symbol_refs_file_line ON symbol_refs(file_id, line_no);
      CREATE INDEX IF NOT EXISTS idx_symbol_refs_call ON symbol_refs(call_offset) WHERE call_offset IS NOT NULL;
    `);
    const rebuild = !hasColumn('symbols_fts', 'docstring');
    if (rebuild) {
      db.exec(`
        DROP TRIGGER IF EXISTS symbols_ai;
        DROP TRIGGER IF EXISTS symbols_ad;
        DROP TABLE IF EXISTS symbols_fts;
      `);
    }
    db.exec(SYMBOL_SEARCH_SQL);
    if (rebuild || (
      db.prepare('SELECT 1 FROM symbols LIMIT 1').get() &&
      !db.prepare('SELECT 1 FROM symbols_fts_docsize LIMIT 1').get()
    )) {
      db.exec("INSERT INTO symbols_fts(symbols_fts) VALUES('rebuild');");
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

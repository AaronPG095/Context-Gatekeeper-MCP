import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { getDefaultDbPath, openDatabase } from '../src/store/db.js';
import { AST_INDEX_VERSION, SymbolStore } from '../src/store/symbols.js';

describe('ArtifactStore (node:sqlite FTS5)', () => {
  const dbs: Array<ReturnType<typeof openDatabase>> = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
  });

  function createStore() {
    const db = openDatabase(':memory:');
    dbs.push(db);
    return new ArtifactStore(db);
  }

  it('saves raw lines and retrieves exact line ranges', () => {
    const store = createStore();
    const record = store.saveArtifact({
      command: 'dotnet build',
      cwd: 'C:\\repo',
      exitCode: 1,
      durationMs: 120,
      summaryText: 'Build FAILED',
      lines: [
        { stream: 'stdout', text: 'line 1 restore' },
        { stream: 'stdout', text: 'line 2 compile' },
        { stream: 'stderr', text: 'error CS1002: ; expected' },
        { stream: 'stdout', text: 'line 4 done' },
      ],
    });

    expect(record.id).toMatch(/^art_[0-9a-f]{8}$/);
    const chunk = store.fetchByLineRange(record.id, 2, 3);
    expect(chunk.map((c) => c.line_no)).toEqual([2, 3]);
    expect(chunk[1].text).toContain('CS1002');
  });

  it('searches via FTS5 and merges overlapping context ranges', () => {
    const store = createStore();
    const record = store.saveArtifact({
      command: 'vitest run',
      cwd: 'C:\\repo',
      exitCode: 1,
      durationMs: 250,
      summaryText: '2 failed',
      lines: [
        { stream: 'stdout', text: 'line 1 ok' },
        { stream: 'stdout', text: 'line 2 error TS2345: Argument type mismatch' },
        { stream: 'stdout', text: 'line 3 at foo.ts:10' },
        { stream: 'stdout', text: 'line 4 error TS2345: Another mismatch' },
        { stream: 'stdout', text: 'line 5 ok' },
      ],
    });

    const hits = store.searchLines(record.id, 'TS2345', { contextLines: 1 });
    expect(hits.map((h) => h.line_no)).toEqual([1, 2, 3, 4, 5]);
    expect(hits.filter((h) => h.isMatch).map((h) => h.line_no)).toEqual([2, 4]);

    // Multi-word non-contiguous query only succeeds via FTS5 (not LIKE substring fallback).
    const multiWordHits = store.searchLines(record.id, 'TS2345 mismatch', { contextLines: 0 });
    expect(multiWordHits.map((h) => h.line_no)).toEqual([2, 4]);
  });

  it('evicts oldest artifacts beyond maxArtifacts', () => {
    const store = createStore();
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const rec = store.saveArtifact({
        command: `echo ${i}`,
        cwd: 'C:\\repo',
        exitCode: 0,
        durationMs: 5,
        summaryText: `${i}`,
        lines: [{ stream: 'stdout', text: `output ${i}` }],
        maxArtifacts: 2,
      });
      ids.push(rec.id);
    }

    expect(store.getArtifact(ids[0])).toBeUndefined();
    expect(store.getArtifact(ids[1])).toBeUndefined();
    expect(store.getArtifact(ids[2])).toBeDefined();
    expect(store.getArtifact(ids[3])).toBeDefined();
    expect(store.listArtifactIds()).toEqual([ids[3], ids[2]]);
  });

  it('computes deterministic OS cache paths outside target repos', () => {
    vi.stubEnv('CONTEXTPLANE_CACHE_DIR', undefined);
    vi.stubEnv('CGK_CACHE_DIR', undefined);
    const p1 = getDefaultDbPath('C:\\Repos\\Alpha');
    const p2 = getDefaultDbPath('C:\\Repos\\Alpha');
    const p3 = getDefaultDbPath('C:\\Repos\\Beta');
    expect(p1).toBe(p2);
    expect(p1).not.toBe(p3);
    expect(p1).toContain('context-gatekeeper');
    expect(p1).not.toContain('Alpha');
  });

  it('ignores both cache directories during workspace indexing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'contextplane-index-'));
    const db = openDatabase(':memory:');
    dbs.push(db);
    const symbols = new SymbolStore(db);

    try {
      writeFileSync(join(dir, 'visible.ts'), 'export function visible() {}\n');
      for (const cacheDir of ['.contextplane', '.context-gatekeeper']) {
        mkdirSync(join(dir, cacheDir));
        writeFileSync(join(dir, cacheDir, 'ignored.ts'), 'export function ignored() {}\n');
      }

      expect(await indexWorkspace(symbols, dir)).toMatchObject({ indexed: 1, totalFiles: 1 });
      expect(symbols.getFileMeta('visible.ts')).toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates legacy pre-v0.2 databases missing summary_text via ALTER TABLE', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-legacy-db-'));
    const dbPath = join(dir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE artifacts (
          id TEXT PRIMARY KEY,
          command TEXT NOT NULL,
          cwd TEXT NOT NULL,
          exit_code INTEGER NOT NULL,
          duration_ms INTEGER NOT NULL,
          raw_bytes INTEGER NOT NULL,
          raw_lines INTEGER NOT NULL,
          summary_bytes INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      legacy.close();

      const migrated = openDatabase(dbPath);
      const store = new ArtifactStore(migrated);
      const rec = store.saveArtifact({
        command: 'echo ok',
        cwd: dir,
        exitCode: 0,
        durationMs: 1,
        summaryText: 'ok',
        lines: [{ stream: 'stdout', text: 'ok' }],
      });
      expect(rec.summary_text).toBe('ok');

      // Also verify symbols_fts rebuilds cleanly on pre-v0.3 DBs with existing symbols.
      migrated.exec(
        "INSERT INTO files (rel_path, lang, sha256, mtime_ms, line_count, indexed_at) VALUES ('a.ts', 'typescript', 'x', 1, 10, 1);",
      );
      migrated.exec(
        "INSERT INTO symbols (file_id, name, qualified_name, kind, signature, is_exported, start_line, end_line) VALUES (1, 'LegacyFn', 'LegacyFn', 'function', 'function LegacyFn()', 1, 1, 2);",
      );
      migrated.exec('DROP TRIGGER symbols_ai; DROP TRIGGER symbols_ad; DROP TABLE symbols_fts;');
      migrated.close();

      const rebuilt = openDatabase(dbPath);
      dbs.push(rebuilt);
      const hits = rebuilt
        .prepare("SELECT rowid FROM symbols_fts WHERE symbols_fts MATCH '\"LegacyFn\"'")
        .all();
      expect(hits).toHaveLength(1);
      rebuilt.exec('DELETE FROM files WHERE id = 1;');
    } finally {
      while (dbs.length > 0) dbs.pop()?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates a populated v0.7 symbol index and backfills docs from unchanged files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-legacy-symbols-'));
    try {
      const dbPath = join(dir, 'index.db');
      const sourcePath = join(dir, 'legacy.ts');
      writeFileSync(sourcePath, '// Interpolates bathymetry.\nexport function LegacyFn() {}\n');
      utimesSync(sourcePath, new Date('2000-01-01'), new Date('2000-01-01'));
      const legacy = openDatabase(dbPath);
      dbs.push(legacy);
      await indexWorkspace(new SymbolStore(legacy), dir);
      legacy.exec(`
        DROP TRIGGER symbols_ai;
        DROP TRIGGER symbols_ad;
        DROP TABLE symbols_fts;
        ALTER TABLE symbols DROP COLUMN docstring;
        ALTER TABLE files DROP COLUMN ast_version;
        CREATE VIRTUAL TABLE symbols_fts USING fts5(
          name, qualified_name, signature, content='symbols', content_rowid='id'
        );
        INSERT INTO symbols_fts(symbols_fts) VALUES('rebuild');
      `);
      dbs.pop()?.close();

      const migrated = openDatabase(dbPath);
      dbs.push(migrated);
      const symbols = new SymbolStore(migrated);
      const matchingCount = (query: string) => migrated.prepare(
        'SELECT rowid FROM symbols_fts WHERE symbols_fts MATCH ?',
      ).all(query).length;
      expect(matchingCount('LegacyFn')).toBe(1);
      expect(symbols.getFileMeta('legacy.ts')?.ast_version).toBe(0);
      expect(await indexWorkspace(symbols, dir)).toMatchObject({ indexed: 1 });
      expect(symbols.getFileMeta('legacy.ts')?.ast_version).toBe(AST_INDEX_VERSION);
      expect(matchingCount('"bathymetry."')).toBe(1);
      expect(symbols.searchSymbols('bathymetry')).toEqual([
        expect.objectContaining({ qualified_name: 'LegacyFn' }),
      ]);
      expect(await indexWorkspace(symbols, dir)).toMatchObject({ skipped: 1 });

      writeFileSync(sourcePath, 'export function Replacement() {}\n');
      expect(await indexWorkspace(symbols, dir)).toMatchObject({ indexed: 1 });
      expect(matchingCount('"bathymetry."')).toBe(0);
      expect(matchingCount('LegacyFn')).toBe(0);
      expect(matchingCount('Replacement')).toBe(1);
    } finally {
      while (dbs.length > 0) dbs.pop()?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

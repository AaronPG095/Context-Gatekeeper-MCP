import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { reciprocalRankFusion } from '../src/store/semantic.js';
import { SymbolStore } from '../src/store/symbols.js';

function saveSymbol(store: SymbolStore, relPath: string, name: string, docstring = ''): void {
  store.upsertFileIndex({
    relPath, lang: 'typescript', sha256: name, mtimeMs: 1, lineCount: 1, refs: [],
    symbols: [{
      name, qualifiedName: name, docstring, signature: `function ${name}()`,
      kind: 'function', isExported: true, startLine: 1, endLine: 1,
    }],
  });
}

describe('hybrid symbol retrieval', () => {
  it('combines reciprocal ranks once per candidate and breaks ties by first occurrence', () => {
    expect(reciprocalRankFusion(['lexical', 'both', 'both'], ['semantic', 'both']))
      .toEqual(['both', 'lexical', 'semantic']);
    expect(reciprocalRankFusion([], ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('fuses BM25 and local concept similarity for existing symbols, scoped to indexed paths', () => {
    const db = openDatabase(':memory:');
    try {
      const store = new SymbolStore(db);
      saveSymbol(store, 'src/a.ts', 'audit', 'authentication.');
      saveSymbol(store, 'src/b.ts', 'authentication');
      saveSymbol(store, 'src/c.ts', 'verifyCredentials');
      saveSymbol(store, 'src-other/a.ts', 'login');
      saveSymbol(store, 'src/d.ts', 'unrelated');

      expect(store.searchSymbols('authentication', 10, 'src').map((hit) => hit.qualified_name))
        .toEqual(['audit', 'authentication']);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'symbol_embeddings_%'").all()).toEqual([]);
      const hybrid = new SymbolStore(db, true);
      const hits = hybrid.searchSymbols('authentication', 10, 'src');
      expect(hits.map((hit) => hit.qualified_name)).toEqual(['authentication', 'audit', 'verifyCredentials']);
      expect(hybrid.searchSymbols('authentication', 1, 'src')).toEqual(hits.slice(0, 1));
      expect(hybrid.searchSymbols('authentication', 10, 'src')).toEqual(hits);
      expect(hybrid.searchSymbols('authentication', 10, 'src-other/a.ts').map((hit) => hit.qualified_name))
        .toEqual(['login']);
      expect(hybrid.searchSymbols('"!"')).toEqual([]);

      saveSymbol(store, 'src/c.ts', 'verifyChecksum');
      expect(hybrid.searchSymbols('authentication', 10, 'src/c.ts')).toEqual([]);
      expect(db.prepare(`
        SELECT COUNT(*) AS count FROM symbol_embeddings_v1 e LEFT JOIN symbols s ON s.id = e.symbol_id
        WHERE s.id IS NULL
      `).get()?.count).toBe(0);
    } finally {
      db.close();
    }
  });

  it('can search inside a snapshot and while another connection has the write lock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cgk-semantic-'));
    const db = openDatabase(join(dir, 'index.db'));
    const writer = openDatabase(join(dir, 'index.db'));
    try {
      const store = new SymbolStore(db, true);
      saveSymbol(store, 'accounts.ts', 'removeCredentials');
      const query = () => store.searchSymbols('delete credentials');
      const cold = store.readSnapshot(query);
      expect(cold.map((hit) => hit.qualified_name)).toEqual(['removeCredentials']);
      writer.exec('BEGIN IMMEDIATE');
      expect(query()).toEqual(cold);
      expect(db.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000);
      writer.exec('COMMIT');
      expect(query()).toEqual(cold);
      expect(db.prepare('SELECT COUNT(*) AS count FROM symbol_embeddings_v1').get()?.count).toBe(1);
      writer.exec('BEGIN IMMEDIATE');
      expect(store.readSnapshot(query)).toEqual(cold);
      expect(query()).toEqual(cold);
    } finally {
      writer.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('improves top-five recall on conceptual queries over ContextPlane source', async () => {
    const queries = [
      ['cache directory', 'getCacheDir'],
      ['prune stale caches', 'pruneStaleCacheDbs'],
      ['format report', 'formatStatsReport'],
      ['stored output', 'ArtifactRecord'],
      ['artifact output lines', 'ArtifactStore.searchLines'],
      ['serialize session context', 'formatSessionLedger'],
      ['persist semantic vectors', 'cacheEmbeddings'],
      ['scip index file', 'readScipIndex'],
      ['rule stats summary', 'RuleStatsRow'],
      ['normalizing relative paths', 'normalizeRelPath'],
      ['indexed declaration replacement', 'editSymbol'],
      ['repository source tree', 'walkSources'],
      ['capture size limits', 'CommandCapture'],
      ['find callers', 'SymbolStore.getImpact'],
    ];
    const db = openDatabase(':memory:');
    try {
      const lexical = new SymbolStore(db);
      const hybrid = new SymbolStore(db, true);
      await indexWorkspace(lexical, resolve('src'));
      const recall = (store: SymbolStore) => queries.filter(([query, expected]) =>
        store.searchSymbols(query, 5).some((hit) => hit.qualified_name === expected),
      ).length / queries.length;
      const baseline = recall(lexical);
      expect(baseline).toBeGreaterThan(0);
      expect(recall(hybrid)).toBeGreaterThanOrEqual(baseline * 1.25);
    } finally {
      db.close();
    }
  });
});

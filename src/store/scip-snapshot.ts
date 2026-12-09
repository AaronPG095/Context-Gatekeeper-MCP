import type { DatabaseSync } from 'node:sqlite';

export interface ScipDocumentFacts {
  path: string;
  lang: string;
  hash: string;
  mtime: number;
  lines: number;
  symbols: string[];
  definitions: Array<{
    id: string;
    name: string;
    kind: string;
    signature: string;
    docstring: string;
    exported: boolean;
    nameOffset: number;
    startOffset: number;
    endOffset: number;
    startLine: number;
    endLine: number;
  }>;
  references: Array<{
    id: string;
    name: string;
    local: boolean;
    offset: number;
    line: number;
    column: number;
    snippet: string;
  }>;
  relationships: Array<{
    id: string;
    target: string;
    reference: boolean;
    implementation: boolean;
    typeDefinition: boolean;
    definition: boolean;
  }>;
}

export type ScipSnapshot = readonly ScipDocumentFacts[];

/** Apply one compiler snapshot inside the SymbolStore write transaction. */
export function writeScipSnapshot(db: DatabaseSync, documents: ScipSnapshot, astVersion: number): void {
  db.exec(`
    DELETE FROM symbol_refs WHERE ts_binding = 'scip';
    DELETE FROM symbols WHERE id IN (SELECT symbol_id FROM scip_symbols WHERE added = 1);
    DELETE FROM scip_symbols;
  `);
  const previous = db.prepare('SELECT f.id, f.rel_path FROM files f JOIN scip_files sf ON sf.file_id = f.id').all();
  const importedPaths = new Set(documents.map(({ path }) => path));
  const deleteFile = db.prepare('DELETE FROM files WHERE id = ?');
  for (const { id, rel_path } of previous) if (!importedPaths.has(String(rel_path))) deleteFile.run(id);

  const fileByPath = db.prepare('SELECT id, sha256 FROM files WHERE rel_path = ?');
  const scipOnly = db.prepare('SELECT 1 FROM scip_files WHERE file_id = ?');
  const addFile = db.prepare(`INSERT INTO files (rel_path, lang, sha256, mtime_ms, line_count, indexed_at, ast_version)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`);
  const markFile = db.prepare('INSERT INTO scip_files VALUES (?)');
  const findSymbol = db.prepare(`SELECT id, name FROM symbols WHERE file_id = ? AND ts_name_offset = ?
    AND name = ? ORDER BY id LIMIT 2`);
  const addSymbol = db.prepare(`INSERT INTO symbols (file_id, name, qualified_name, kind, signature, docstring,
    is_exported, start_line, end_line, ts_name_offset, ts_start_offset, ts_end_offset)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const mapSymbol = db.prepare('INSERT INTO scip_symbols VALUES (?, ?, ?, ?)');
  const addRelationship = db.prepare(`INSERT INTO scip_relationships VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET reference = max(reference, excluded.reference),
      implementation = max(implementation, excluded.implementation),
      type_definition = max(type_definition, excluded.type_definition), definition = max(definition, excluded.definition)`);
  const fileIds = new Map<string, number>();
  const targets = new Map<string, Map<number, string>>();
  const aliases = new Map<string, Set<string>>();

  for (const doc of documents) {
    let existing = fileByPath.get(doc.path);
    if (existing && existing.sha256 !== doc.hash) {
      if (!scipOnly.get(existing.id)) throw new Error(`Source changed during SCIP import: ${doc.path}`);
      deleteFile.run(existing.id);
      existing = undefined;
    }
    const file = existing ?? addFile.get(doc.path, doc.lang, doc.hash, doc.mtime, doc.lines, Date.now(), astVersion)!;
    const fileId = Number(file.id);
    if (!existing) markFile.run(fileId);
    fileIds.set(doc.path, fileId);
    const defined = new Set<string>();
    for (const fact of doc.definitions) {
      defined.add(fact.id);
      const candidates = findSymbol.all(fileId, fact.nameOffset, fact.name);
      const match = candidates.length === 1 ? candidates[0] : undefined;
      const symbolId = match ? Number(match.id) : Number(addSymbol.run(
        fileId, fact.name, fact.id, fact.kind, fact.signature, fact.docstring, Number(fact.exported),
        fact.startLine, fact.endLine, fact.nameOffset, fact.startOffset, fact.endOffset,
      ).lastInsertRowid);
      mapSymbol.run(fileId, fact.id, symbolId, Number(!match));
      const entries = targets.get(fact.id) ?? new Map<number, string>();
      entries.set(symbolId, fact.name);
      targets.set(fact.id, entries);
    }
    for (const id of doc.symbols) {
      if (!defined.has(id)) mapSymbol.run(fileId, id, null, 0);
    }
    for (const rel of doc.relationships) {
      addRelationship.run(fileId, rel.id, rel.target, Number(rel.reference), Number(rel.implementation),
        Number(rel.typeDefinition), Number(rel.definition));
      if (rel.definition) {
        const definitions = aliases.get(rel.id) ?? new Set<string>();
        definitions.add(rel.target);
        aliases.set(rel.id, definitions);
      }
    }
  }

  const astSite = db.prepare(`SELECT r.id, r.call_offset, r.scoped_only FROM symbol_refs r
    WHERE r.file_id = ? AND r.line_no = ? AND coalesce(r.callee_col, r.col_no) = ?
      AND r.ts_binding IS NOT 'scip'`);
  const addRef = db.prepare(`INSERT INTO symbol_refs (file_id, symbol_name, line_no, col_no, snippet, scoped_only,
    ts_binding, ts_offset, call_offset, target_symbol_id) VALUES (?, ?, ?, ?, ?, ?, 'scip', ?, ?, ?)`);
  const override = db.prepare('INSERT INTO scip_overrides VALUES (?, ?)');
  for (const doc of documents) {
    const fileId = fileIds.get(doc.path)!;
    const seen = new Set<string>();
    for (const ref of doc.references) {
      const key = JSON.stringify([ref.offset, ref.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      const definitions = new Map<number, string>();
      const visited = new Set<string>();
      const pending = [ref.id];
      for (const id of pending) {
        if (visited.has(id)) continue;
        visited.add(id);
        for (const [target, name] of targets.get(id) ?? []) definitions.set(target, name);
        for (const alias of aliases.get(id) ?? []) pending.push(alias);
      }
      const sites = astSite.all(fileId, ref.line, ref.column);
      const [target, name] = definitions.size === 1 ? [...definitions][0] : [null, ref.name];
      const call = target !== null ? sites.find((site) => site.call_offset !== null)?.call_offset ?? null : null;
      const visibleByName = sites.length ? sites.some((site) => site.scoped_only === 0) : !ref.local;
      const { lastInsertRowid } = addRef.run(
        fileId, name, ref.line, ref.column, ref.snippet, Number(target === null || !visibleByName),
        ref.offset, call, target,
      );
      if (target !== null) {
        for (const site of sites) override.run(site.id, lastInsertRowid);
      }
    }
  }
}

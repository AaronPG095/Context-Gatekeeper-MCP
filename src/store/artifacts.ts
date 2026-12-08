import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CommandCapture } from '../compress/capture.js';
import { insertArtifactLines, withTransaction } from './db.js';

export type OutputStream = 'stdout' | 'stderr';

export const ARTIFACT_PREVIEW_BYTES = 64 * 1024;
export const ARTIFACT_PREVIEW_LINES = 500;
export const ARTIFACT_TRUNCATION_NOTICE = '[Artifact truncated. Use fetch_chunk for more output.]\n';

export interface OutputLine {
  stream: OutputStream;
  text: string;
}

export interface ArtifactRecord {
  id: string;
  command: string;
  cwd: string;
  exit_code: number;
  duration_ms: number;
  raw_bytes: number;
  raw_chars: number | null;
  raw_lines: number;
  summary_bytes: number;
  summary_text: string;
  created_at: number;
}

export interface ArtifactLineRow {
  line_no: number;
  stream: OutputStream;
  text: string;
  isMatch?: boolean;
}

interface ArtifactMetadata {
  command: string;
  cwd: string;
  exitCode: number;
  durationMs: number;
  summaryText: string;
  rule?: string;
  maxArtifacts?: number;
}

export interface SaveArtifactInput extends ArtifactMetadata {
  lines: OutputLine[];
}

interface SaveCapturedArtifactInput extends ArtifactMetadata {
  capture: CommandCapture;
}

export interface SearchLinesOptions {
  contextLines?: number;
  limit?: number;
}

/**
 * Escapes arbitrary user/agent search terms into a safe FTS5 MATCH expression
 * by quoting each whitespace-separated token so punctuation like `:` or `-`
 * does not trigger FTS5 syntax errors.
 */
export function buildSafeFtsQuery(rawQuery: string, prefix = false): string {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `"${t.replace(/"/g, '""')}"${prefix ? '*' : ''}`);
  return tokens.join(' ');
}

function needsArtifactPreview(rawBytes: number, rawLines: number): boolean {
  return rawBytes > ARTIFACT_PREVIEW_BYTES || rawLines > ARTIFACT_PREVIEW_LINES;
}

/**
 * Persists raw command output into `artifacts` and `artifact_lines` (indexed by FTS5)
 * and provides fast line-range and full-text chunk retrieval.
 */
export class ArtifactStore {
  constructor(private readonly db: DatabaseSync) {}

  readSnapshot<T>(read: () => T): T {
    return withTransaction(this.db, 'read', read);
  }

  saveArtifact(input: SaveArtifactInput | SaveCapturedArtifactInput): ArtifactRecord {
    const id = `art_${randomBytes(4).toString('hex')}`;
    const createdAt = Date.now();
    const { rawBytes, rawChars, lineCount, lines } = 'lines' in input
      ? {
          rawBytes: input.lines.reduce((sum, line) => sum + Buffer.byteLength(line.text, 'utf8') + 1, 0),
          rawChars: input.lines.reduce((sum, line) => sum + line.text.length + 1, 0),
          lineCount: input.lines.length,
          lines: input.lines,
        }
      : {
          rawBytes: input.capture.rawBytes,
          rawChars: input.capture.rawChars,
          lineCount: input.capture.lineCount,
          lines: input.capture.readLines(),
        };
    const summaryBytes = Buffer.byteLength(input.summaryText, 'utf8');
    const maxArtifacts = input.maxArtifacts ?? 200;

    const insertArtifact = this.db.prepare(`
      INSERT INTO artifacts (
        id, command, cwd, exit_code, duration_ms,
        raw_bytes, raw_chars, raw_lines, summary_bytes, summary_text, rule, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    withTransaction(this.db, 'write', () => {
      insertArtifact.run(
        id,
        input.command,
        input.cwd,
        input.exitCode,
        Math.round(input.durationMs),
        rawBytes,
        rawChars,
        lineCount,
        summaryBytes,
        input.summaryText,
        input.rule ?? null,
        createdAt,
      );

      if (needsArtifactPreview(rawBytes, lineCount)) {
        this.insertLinesWithPreview(id, lines);
      } else {
        insertArtifactLines(this.db, id, lines);
      }
      if ('capture' in input) input.capture.dispose();

      if (maxArtifacts > 0) {
        this.evictOldest(maxArtifacts);
      }
    });

    return {
      id,
      command: input.command,
      cwd: input.cwd,
      exit_code: input.exitCode,
      duration_ms: Math.round(input.durationMs),
      raw_bytes: rawBytes,
      raw_chars: rawChars,
      raw_lines: lineCount,
      summary_bytes: summaryBytes,
      summary_text: input.summaryText,
      created_at: createdAt,
    };
  }

  getLatestArtifactForCommand(command: string, cwd: string): ArtifactRecord | undefined {
    return this.db
      .prepare(
        `SELECT * FROM artifacts
         WHERE command = ? AND cwd = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(command, cwd) as ArtifactRecord | undefined;
  }

  getArtifact(id: string): ArtifactRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as ArtifactRecord | undefined;
    return row;
  }

  getArtifactSize(id: string): { raw_bytes: number; raw_lines: number } | undefined {
    return this.db.prepare('SELECT raw_bytes, raw_lines FROM artifacts WHERE id = ?').get(id) as
      { raw_bytes: number; raw_lines: number } | undefined;
  }

  private insertLinesWithPreview(id: string, lines: Iterable<OutputLine>): void {
    const preview = Buffer.alloc(ARTIFACT_PREVIEW_BYTES - Buffer.byteLength(ARTIFACT_TRUNCATION_NOTICE));
    let bytes = 0;
    let remainingLines = ARTIFACT_PREVIEW_LINES - 1;
    function* capturePreview() {
      for (const line of lines) {
        if (remainingLines > 0 && bytes < preview.length) {
          const capacity = preview.length - bytes - 1;
          const written = preview.write(line.text, bytes, capacity, 'utf8');
          bytes += written;
          preview[bytes++] = 10;
          remainingLines = written < Buffer.byteLength(line.text) ? 0 : remainingLines - 1;
        }
        yield line;
      }
    }
    insertArtifactLines(this.db, id, capturePreview());
    this.db.prepare('INSERT INTO artifact_previews (artifact_id, text) VALUES (?, ?)')
      .run(id, preview.subarray(0, bytes));
  }

  readTextPreview(id: string): string | undefined {
    const artifact = this.getArtifactSize(id);
    if (!artifact) return;
    if (needsArtifactPreview(artifact.raw_bytes, artifact.raw_lines)) {
      // Older large artifacts have no precomputed preview. Avoid loading their raw rows.
      const row = this.db.prepare('SELECT text FROM artifact_previews WHERE artifact_id = ?').get(id) as
        { text: Uint8Array } | undefined;
      return (row ? Buffer.from(row.text).toString('utf8') : '') + ARTIFACT_TRUNCATION_NOTICE;
    }
    return this.fetchByLineRange(id, 1, artifact.raw_lines).map(({ text }) => text + '\n').join('');
  }

  listArtifactIds(): string[] {
    return (this.db
      .prepare('SELECT id FROM artifacts ORDER BY created_at DESC, rowid DESC')
      .all() as { id: string }[]).map(({ id }) => id);
  }

  fetchByLineRange(
    artifactId: string,
    startLine: number,
    endLine: number,
  ): ArtifactLineRow[] {
    return [...this.iterateLineRange(artifactId, startLine, Math.max(startLine, endLine))];
  }

  *iterateLineRange(
    artifactId: string,
    startLine: number,
    endLine: number,
  ): Generator<ArtifactLineRow> {
    // node:sqlite decodes TEXT through the first NUL. Read those rows as bytes.
    const statement = this.db.prepare(
      `SELECT line_no, stream,
              CASE WHEN instr(text, char(0)) > 0 THEN CAST(text AS BLOB) ELSE text END AS text
       FROM artifact_lines
       WHERE artifact_id = ? AND line_no BETWEEN ? AND ?
       ORDER BY line_no ASC`,
    );
    const bindings = [artifactId, Math.max(1, Math.floor(startLine)), Math.floor(endLine)] as const;
    const rows = typeof statement.iterate === 'function'
      ? statement.iterate(...bindings)
      : statement.all(...bindings).values();
    for (const row of rows as unknown as Iterable<Omit<ArtifactLineRow, 'text'> & { text: string | Uint8Array }>) {
      yield { ...row, text: typeof row.text === 'string' ? row.text : Buffer.from(row.text).toString('utf8') };
    }
  }

  searchLines(
    artifactId: string,
    query: string,
    options: SearchLinesOptions = {},
  ): ArtifactLineRow[] {
    const matches = this.searchLineNumbers(artifactId, query, Math.max(1, options.limit ?? 50));
    return [...this.iterateSearchRows(artifactId, matches, Math.max(0, options.contextLines ?? 2))];
  }

  searchLineNumbers(artifactId: string, query: string, limit: number): number[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    let matchedLineNos: number[] = [];
    const ftsQuery = buildSafeFtsQuery(trimmed);

    if (ftsQuery) {
      try {
        const rows = this.db
          .prepare(
            `SELECT line_no
             FROM artifact_lines_fts
             WHERE artifact_id = ? AND artifact_lines_fts MATCH ?
             ORDER BY line_no ASC
             LIMIT ?`,
          )
          .all(artifactId, ftsQuery, limit) as Array<{ line_no: number }>;
        matchedLineNos = rows.map((r) => r.line_no);
      } catch {
        // Fall through to substring LIKE search if FTS5 rejects the query.
      }
    }

    if (matchedLineNos.length === 0) {
      const escaped = trimmed.replace(/[\\%_]/g, (m) => `\\${m}`);
      const rows = this.db
        .prepare(
          `SELECT line_no
           FROM artifact_lines
           WHERE artifact_id = ? AND text LIKE ? ESCAPE '\\'
           ORDER BY line_no ASC
           LIMIT ?`,
        )
        .all(artifactId, `%${escaped}%`, limit) as Array<{ line_no: number }>;
      matchedLineNos = rows.map((r) => r.line_no);
    }

    return matchedLineNos;
  }

  *iterateSearchRows(
    artifactId: string,
    matches: number[],
    contextLines: number,
    startLine = 1,
    contextOnly = false,
  ): Generator<ArtifactLineRow> {
    const matchSet = new Set(matches);
    const ranges = mergeLineRanges(
      matches.map((n) => [Math.max(1, n - contextLines), n + contextLines]),
    );
    for (const [start, end] of ranges) {
      if (end < startLine) continue;
      for (const row of this.iterateLineRange(artifactId, Math.max(start, startLine), end)) {
        const isMatch = matchSet.has(row.line_no);
        if (!contextOnly || !isMatch) yield { ...row, isMatch };
      }
    }
  }

  private evictOldest(maxArtifacts: number): void {
    this.db
      .prepare(
        `DELETE FROM artifacts
         WHERE id IN (
           SELECT id FROM artifacts
           ORDER BY created_at DESC, rowid DESC
           LIMIT -1 OFFSET ?
         )`,
      )
      .run(maxArtifacts);
  }
}

function mergeLineRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];

  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    const prev = merged[merged.length - 1];
    if (start <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

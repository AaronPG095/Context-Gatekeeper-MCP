import type { ArtifactLineRow, ArtifactStore } from '../store/artifacts.js';

export const DEFAULT_MAX_RANGE_LINES = 120;
export const DEFAULT_MAX_RANGE_CHARS = 8_000;

export interface FetchChunkInput {
  artifact_id: string;
  query?: string;
  line_range?: [number, number] | string;
  context_lines?: number;
  limit?: number;
  max_lines?: number;
}

export interface FetchChunkResult {
  artifact_id: string;
  total_lines: number;
  mode: 'line_range' | 'fts_query' | 'head';
  returned_lines: number;
  truncated?: boolean;
  content: string;
}

/**
 * Parses `"start-end"`, `"start..end"`, or `[start, end]` into an inclusive
 * 1-based `[start, end]` tuple.
 */
export function parseLineRange(
  range: [number, number] | string,
): [number, number] {
  if (Array.isArray(range)) {
    const [rawStart, rawEnd] = range;
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      throw new Error('Invalid line_range array: values must be finite numbers.');
    }
    const start = Math.max(1, Math.floor(rawStart));
    const end = Math.max(start, Math.floor(rawEnd));
    return [start, end];
  }
  const match = range.trim().match(/^(\d+)\s*(?:\.\.|-|:)\s*(\d+)$/);
  if (!match) {
    throw new Error(`Invalid line_range "${range}". Expected "start-end" or "start..end".`);
  }
  const start = Math.max(1, Number.parseInt(match[1], 10));
  const end = Math.max(start, Number.parseInt(match[2], 10));
  return [start, end];
}

/**
 * Retrieves exact lines or FTS5-matched chunks (with configurable context)
 * from a stored `artifact_id`.
 */
export function fetchChunk(
  store: ArtifactStore,
  input: FetchChunkInput,
): FetchChunkResult {
  const artifact = store.getArtifact(input.artifact_id);
  if (!artifact) {
    throw new Error(`Artifact not found: ${input.artifact_id}`);
  }

  let mode: FetchChunkResult['mode'] = 'head';
  let rows: ArtifactLineRow[];
  let truncated = false;
  let omittedNote = '';

  if (input.line_range !== undefined) {
    mode = 'line_range';
    const [start, end] = parseLineRange(input.line_range);
    const maxLines =
      input.max_lines !== undefined && Number.isFinite(input.max_lines) && input.max_lines > 0
        ? Math.floor(input.max_lines)
        : DEFAULT_MAX_RANGE_LINES;
    const effectiveEnd = Math.min(end, artifact.raw_lines);
    const clampedEnd = Math.min(effectiveEnd, start + maxLines - 1);
    rows = store.fetchByLineRange(input.artifact_id, start, clampedEnd);
    if (effectiveEnd > clampedEnd) {
      truncated = true;
      omittedNote = `\n... (capped at ${maxLines} lines, L${clampedEnd + 1}-L${effectiveEnd} omitted; pass narrower line_range or max_lines)`;
    }
  } else if (input.query && input.query.trim().length > 0) {
    mode = 'fts_query';
    rows = store.searchLines(input.artifact_id, input.query, {
      contextLines: input.context_lines ?? 2,
      limit: input.limit ?? 50,
    });
  } else {
    rows = store.fetchByLineRange(input.artifact_id, 1, 50);
  }

  let content = formatRows(rows) + omittedNote;
  if (mode === 'line_range' && input.max_lines === undefined && content.length > DEFAULT_MAX_RANGE_CHARS) {
    const formatted = rows.map(formatRow);
    const lastLine = rows.at(-1)!.line_no;
    let shown = 0;
    let chars = 0;

    for (const line of formatted) {
      const nextChars = chars + line.length + Number(shown > 0);
      if (nextChars + rangeCharNote(rows[shown].line_no, lastLine, omittedNote).length > DEFAULT_MAX_RANGE_CHARS) break;
      chars = nextChars;
      shown += 1;
    }

    const firstOmitted = rows[shown].line_no;
    rows = rows.slice(0, shown);
    const note = rangeCharNote(firstOmitted, lastLine, omittedNote);
    content = shown > 0 ? formatted.slice(0, shown).join('\n') + note : note.trimStart();
    truncated = true;
  }
  return {
    artifact_id: input.artifact_id,
    total_lines: artifact.raw_lines,
    mode,
    returned_lines: rows.length,
    ...(truncated ? { truncated: true } : {}),
    content,
  };
}

function rangeCharNote(first: number, last: number, lineCapNote: string): string {
  return `\n... (capped at ${DEFAULT_MAX_RANGE_CHARS} characters, L${first}-L${last} omitted; pass max_lines)${lineCapNote}`;
}

function formatRow(row: ArtifactLineRow): string {
  const marker = row.isMatch ? '*' : ' ';
  return `${marker}L${row.line_no}: ${row.text}`;
}

function formatRows(rows: ArtifactLineRow[]): string {
  if (rows.length === 0) return '(no matching lines)';
  const out: string[] = [];
  let prevLine = rows[0].line_no - 1;

  for (const row of rows) {
    if (row.line_no > prevLine + 1) {
      out.push('---');
    }
    out.push(formatRow(row));
    prevLine = row.line_no;
  }
  return out.join('\n');
}

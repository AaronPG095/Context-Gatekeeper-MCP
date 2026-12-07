import { createHash } from 'node:crypto';
import type { ArtifactLineRow, ArtifactStore } from '../store/artifacts.js';
import { RESPONSE_CHAR_BUDGET, safeFragmentEnd } from './response-budget.js';

export const DEFAULT_MAX_RANGE_LINES = 120;

export interface FetchChunkInput {
  artifact_id: string;
  query?: string;
  line_range?: [number, number] | string;
  context_lines?: number;
  limit?: number;
  max_lines?: number;
  cursor?: string;
}

export interface FetchChunkResult {
  artifact_id: string;
  total_lines: number;
  mode: 'line_range' | 'fts_query' | 'head';
  returned_lines: number;
  truncated?: boolean;
  content: string;
  continuation?: string;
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

interface Position {
  section: number;
  line: number;
  offset: number;
}

const FIRST: Position = { section: 0, line: 1, offset: 0 };
const INVALID_CURSOR = 'Invalid fetch_chunk cursor or request arguments changed.';

export function formatFetchHeader(result: Omit<FetchChunkResult, 'content'>): string {
  return `[${result.artifact_id} mode=${result.mode} lines=${result.returned_lines}/${result.total_lines}]\n`;
}

export function fetchChunk(
  store: ArtifactStore,
  input: FetchChunkInput,
  reservedChars?: number,
): FetchChunkResult {
  return store.readSnapshot(() => {
    const artifact = store.getArtifact(input.artifact_id);
    if (!artifact) {
      throw new Error(`Artifact not found (expired or evicted): ${input.artifact_id}`);
    }

    const range = input.line_range === undefined ? undefined : parseLineRange(input.line_range);
    const query = range ? '' : input.query?.trim() ?? '';
    const mode = range ? 'line_range' : query ? 'fts_query' : 'head';
    const maxLines = positiveInt(input.max_lines, range ? DEFAULT_MAX_RANGE_LINES : artifact.raw_lines);
    const context = Math.min(artifact.raw_lines, Math.max(0, Math.floor(input.context_lines ?? 2)));
    const limit = positiveInt(input.limit, 50);
    const start = range?.[0] ?? 1;
    const end = Math.min(artifact.raw_lines, range?.[1] ?? 50);
    const key = createHash('sha256')
      .update(JSON.stringify([artifact.id, artifact.created_at, mode, start, end, query, context, limit, maxLines]))
      .digest('base64url');
    const position = input.cursor === undefined ? { ...FIRST, line: start } : decodeCursor(input.cursor, key);
    if (position.line < start || (!query && position.section !== 0)) throw new Error(INVALID_CURSOR);
    const meta = { artifact_id: artifact.id, total_lines: artifact.raw_lines, mode } as const;
    const capacity = RESPONSE_CHAR_BUDGET - (reservedChars ??
      formatFetchHeader({ ...meta, returned_lines: artifact.raw_lines }).length) - 1;
    const rows = selectedRows(store, artifact.id, position, end, query, context, limit);

    return { ...meta, ...renderPage(rows, position, key, capacity, maxLines, input.cursor !== undefined) };
  });
}

function positiveInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 1
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))
    : fallback;
}

function decodeCursor(cursor: string, key: string): Position {
  const match = /^(0|1)\.(\d{1,16})\.(\d{1,16})\.([\w-]{43})$/.exec(cursor);
  if (!match || match[4] !== key) throw new Error(INVALID_CURSOR);
  const [, section, line, offset] = match.map(Number);
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(offset)) {
    throw new Error(INVALID_CURSOR);
  }
  return { section, line, offset };
}

function* selectedRows(
  store: ArtifactStore,
  artifactId: string,
  position: Position,
  end: number,
  query: string,
  context: number,
  limit: number,
): Generator<ArtifactLineRow & { section: number }> {
  if (!query) {
    for (const row of store.iterateLineRange(artifactId, position.line, end)) {
      yield { ...row, section: 0 };
    }
    return;
  }

  const matches = store.searchLineNumbers(artifactId, query, limit);
  if (position.section === 0) {
    for (const row of store.iterateSearchRows(artifactId, matches, 0, position.line)) {
      yield { ...row, section: 0 };
    }
  }
  if (context > 0) {
    const start = position.section === 1 ? position.line : 1;
    for (const row of store.iterateSearchRows(artifactId, matches, context, start, true)) {
      yield { ...row, section: 1 };
    }
  }
}

function renderPage(
  rows: ReturnType<typeof selectedRows>,
  position: Position,
  key: string,
  capacity: number,
  maxLines: number,
  resuming: boolean,
): Pick<FetchChunkResult, 'content' | 'returned_lines' | 'truncated' | 'continuation'> {
  const cursorAt = (section: number, line: number, offset: number) => `${section}.${line}.${offset}.${key}`;
  const footer = (cursor: string) => `\n... (continue fetch_chunk with cursor="${cursor}")`;
  let content = '';
  let returned = 0;
  let continuation: string | undefined;

  try {
    let current = rows.next();
    if (resuming && (current.done || current.value.line_no !== position.line ||
        current.value.section !== position.section)) throw new Error(INVALID_CURSOR);

    while (!current.done) {
      const row = current.value;
      const next = rows.next();
      const line = `${row.isMatch ? '*' : ' '}L${row.line_no}: ${row.text}${next.done ? '' : '\n'}`;
      const offset = returned === 0 ? position.offset : 0;
      if (offset >= line.length || safeFragmentEnd(line, offset) !== offset) throw new Error(INVALID_CURSOR);
      const nextCursor = next.done ? undefined : cursorAt(next.value.section, next.value.line_no, 0);

      if (content.length + line.length - offset + (nextCursor ? footer(nextCursor).length : 0) <= capacity) {
        content += line.slice(offset);
        returned += 1;
        if (returned < maxLines || !nextCursor) {
          current = next;
          continue;
        }
        continuation = nextCursor;
      } else {
        continuation = cursorAt(row.section, row.line_no, offset);
        if (returned === 0) {
          const reserve = footer(cursorAt(row.section, row.line_no, line.length)).length;
          const end = safeFragmentEnd(line, Math.min(line.length - 1, offset + capacity - reserve));
          if (end <= offset) throw new Error('Insufficient response budget for artifact evidence.');
          content = line.slice(offset, end);
          returned += 1;
          continuation = cursorAt(row.section, row.line_no, end);
        }
      }
      break;
    }
  } finally {
    rows.return(undefined);
  }
  return {
    returned_lines: returned,
    content: continuation ? content + footer(continuation) : content || '(no matching lines)',
    ...(continuation ? { continuation, truncated: true } : {}),
  };
}

import type { OutputLine } from '../../store/artifacts.js';

type JsonRecord = Record<string, unknown>;

const MAX_JSON_CHARS = 1024 * 1024;
const MAX_SHAPE_DEPTH = 12;
const DIAGNOSTIC_KEY = /^(?:errors?|warnings?|exceptions?|failed|failure)$/i;
const DIAGNOSTIC_VALUE = /^(?:warn(?:ing)?|error|fatal|panic|critical|failed|failure|exception|denied)$/i;
const JSON_STRING_OR_NUMBER = /"(?:[^"\\]|\\[\s\S])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return Boolean(value);
}

function inspect(value: unknown, depth = 0): { shape: string; diagnostic: boolean } {
  if (depth > MAX_SHAPE_DEPTH) throw new RangeError('JSON nesting exceeds folding limit.');
  if (Array.isArray(value)) {
    const items = value.map((item) => inspect(item, depth + 1));
    const shapes = [...new Set(items.map((item) => item.shape))].sort();
    return { shape: `[${shapes.join('|')}]`, diagnostic: items.some((item) => item.diagnostic) };
  }
  if (!isRecord(value)) return { shape: value === null ? 'null' : typeof value, diagnostic: false };

  let diagnostic = false;
  const fields = Object.keys(value).sort().map((key) => {
    const field = value[key];
    const child = inspect(field, depth + 1);
    diagnostic ||= child.diagnostic
      || (DIAGNOSTIC_KEY.test(key) && hasValue(field))
      || (/^(?:level|severity|status|statusText|reason)$/i.test(key) && typeof field === 'string' && DIAGNOSTIC_VALUE.test(field))
      || (/^(?:status|statusCode)$/i.test(key) && typeof field === 'number' && field >= 400 && field < 600)
      || (/^(?:ok|success)$/i.test(key) && field === false);
    return `${JSON.stringify(key)}:${child.shape}`;
  });
  return { shape: `{${fields.join(', ')}}`, diagnostic };
}

function readCollection(raw: string): { format: string; rows: unknown[]; context?: string; sourceRows?: string[] } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const sourceRows = raw.split('\n').map((line) => line.trim()).filter(Boolean);
    if (sourceRows.length <= 5 || !sourceRows.every((line) => line.startsWith('{'))) return;
    const rows: unknown[] = sourceRows.map((line) => JSON.parse(line));
    if (rows.every(isRecord)) return { format: 'NDJSON', rows, sourceRows };
    return;
  }

  // Array samples and wrapper metadata are reserialized. Decline folding when
  // that would rewrite a number, including large integer IDs and negative zero.
  for (const [token] of raw.matchAll(JSON_STRING_OR_NUMBER)) {
    if (!token.startsWith('"') && JSON.stringify(Number(token)) !== token) return;
  }
  if (Array.isArray(parsed)) return { format: 'JSON array', rows: parsed };
  if (!isRecord(parsed)) return;
  const arrays = Object.entries(parsed).filter(([, value]) => Array.isArray(value));
  if (arrays.length !== 1) return;
  const [[key, rows]] = arrays;
  const metadata = Object.fromEntries(Object.entries(parsed).filter(([field]) => field !== key));
  return { format: 'JSON array', rows: rows as unknown[], context: `Field ${JSON.stringify(key)}, metadata: ${JSON.stringify(metadata)}` };
}

export function compressJson(lines: OutputLine[], exitCode: number): string | undefined {
  if (exitCode !== 0 || !lines.length) return;
  let length = 0;
  for (const line of lines) {
    length += line.text.length + 1;
    if (line.stream !== 'stdout' || length > MAX_JSON_CHARS) return;
  }
  const raw = lines.map((line) => line.text).join('\n').trim().replace(/^\uFEFF/, '');
  if (!raw.startsWith('[') && !raw.startsWith('{')) return;

  try {
    const collection = readCollection(raw);
    if (!collection || collection.rows.length <= 5) return;
    const { rows, format, context, sourceRows } = collection;
    const shapes = new Map<string, number>();
    const details = rows.map((row) => {
      const detail = inspect(row);
      shapes.set(detail.shape, (shapes.get(detail.shape) ?? 0) + 1);
      return detail;
    });
    let commonShape = '';
    let commonCount = 0;
    for (const [shape, count] of shapes) {
      if (count > commonCount) {
        commonShape = shape;
        commonCount = count;
      }
    }
    if (commonCount <= rows.length / 2) return;

    const out = [`[json] exit=${exitCode} raw_lines=${lines.length}`, `Folded ${format}: ${rows.length} items`];
    if (context) out.push(context);
    out.push(`Schema: ${commonShape}`);
    let shown = 0;
    for (const [i, detail] of details.entries()) {
      const anomaly = detail.diagnostic || detail.shape !== commonShape;
      if (!anomaly && i !== 0 && i !== rows.length - 1) continue;
      const sample = sourceRows?.[i] ?? JSON.stringify(rows[i]);
      out.push(`${anomaly ? 'anomaly' : 'sample'}[${i}]: ${sample}`);
      shown += 1;
    }
    if (shown === rows.length) return;
    out.push(`(${rows.length - shown} items omitted; use fetch_chunk for full output)`);
    const summary = out.join('\n');
    return summary.length < raw.length ? summary : undefined;
  } catch {
    return;
  }
}

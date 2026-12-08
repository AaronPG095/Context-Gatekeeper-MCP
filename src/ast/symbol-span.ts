import { createHash } from 'node:crypto';
import type { SymbolRecord } from '../store/symbols.js';

export function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Map Tree-sitter's UTF-16 offsets in the LF-normalized input back to the original source. */
export function symbolSpan(source: string, symbol: SymbolRecord): { start: number; end: number } | undefined {
  const { ts_start_offset: startOffset, ts_end_offset: endOffset } = symbol;
  if (startOffset == null || endOffset == null || startOffset < 0 || endOffset <= startOffset) return;

  let start = startOffset;
  let end = endOffset;
  for (let cr = source.indexOf('\r\n'); cr !== -1 && cr < end; cr = source.indexOf('\r\n', cr + 2)) {
    if (cr < start) start++;
    end++;
  }
  if (end <= source.length) return { start, end };
}

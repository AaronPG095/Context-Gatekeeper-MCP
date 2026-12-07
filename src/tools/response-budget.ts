export const RESPONSE_CHAR_BUDGET = 12_000;

/** Keep whole map rows and account for the omission notice in the same budget. */
export function budgetRows(
  rows: string[],
  omitted: number,
  notice: (count: number) => string,
): { content: string; included: number } {
  const full = (omitted ? [...rows, notice(omitted)] : rows).join('\n');
  if (full.length <= RESPONSE_CHAR_BUDGET) {
    return { content: full, included: rows.length };
  }

  let length = 0;
  let included = 0;
  for (const row of rows) {
    const remaining = omitted + rows.length - included - 1;
    const nextLength = length + row.length + (included > 0 ? 1 : 0);
    if (nextLength + (remaining ? 1 + notice(remaining).length : 0) > RESPONSE_CHAR_BUDGET) {
      break;
    }
    length = nextLength;
    included += 1;
  }
  return {
    content: [...rows.slice(0, included), notice(omitted + rows.length - included)].join('\n'),
    included,
  };
}

/** Prefer line boundaries. A line larger than a page is returned in exact fragments. */
export function budgetPage(
  body: string,
  offset: number,
  prefix: string,
  continuationText: (offset: number) => string,
): { end: number; footer: string } {
  const capacity = RESPONSE_CHAR_BUDGET - prefix.length;
  if (body.length - offset <= capacity) return { end: body.length, footer: '' };

  // Reserve space for the largest possible offset, including its decimal digits.
  const limit = offset + capacity - continuationText(body.length).length;
  const newline = body.lastIndexOf('\n', limit - 1);
  const end = newline >= offset ? newline + 1 : safeFragmentEnd(body, limit);
  return { end, footer: continuationText(end) };
}

/** Keep UTF-16 surrogate pairs together when a long line must be split. */
export function safeFragmentEnd(text: string, end: number): number {
  const next = text.charCodeAt(end);
  return next >= 0xdc00 && next <= 0xdfff ? end - 1 : end;
}

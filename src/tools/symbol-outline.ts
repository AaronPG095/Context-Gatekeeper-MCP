import { normalizeRelPath, type SymbolStore } from '../store/symbols.js';

const DEFAULT_LIMIT = 80;

export interface SymbolOutlineInput {
  file: string;
  limit?: number;
  query?: string;
}

export interface SymbolOutlineResult {
  file: string;
  symbol_count: number;
  content: string;
}

/**
 * Returns the symbol outline (classes, interfaces, functions, methods,
 * signatures, and `L<start>-L<end>` ranges without bodies) for an indexed file.
 */
export function symbolOutline(
  store: SymbolStore,
  input: SymbolOutlineInput,
): SymbolOutlineResult {
  const file = normalizeRelPath(input.file);
  const meta = store.getFileMeta(file);
  if (!meta) {
    throw new Error(`File not indexed: ${file}`);
  }

  const symbols = store.getFileSymbols(file);
  if (symbols.length === 0) {
    return {
      file,
      symbol_count: 0,
      content: `${file} (${meta.line_count}L): (no symbols extracted)`,
    };
  }

  const query = input.query?.trim().toLowerCase();
  const matches = query
    ? symbols.filter((sym) =>
        sym.qualified_name.toLowerCase().includes(query) || sym.signature.toLowerCase().includes(query),
      )
    : symbols;
  const limit = input.limit ?? DEFAULT_LIMIT;
  const visible = matches.slice(0, limit);
  const lines = [`${file} (${meta.line_count}L):`];
  if (matches.length === 0) lines.push('(no matching symbols)');
  for (const sym of visible) {
    const indent = sym.parent_id ? '  ' : '';
    const exp = sym.is_exported ? 'exported ' : '';
    lines.push(
      `${indent}L${sym.start_line}-L${sym.end_line} [${exp}${sym.kind}] ${sym.qualified_name} — ${sym.signature}`,
    );
  }
  if (matches.length > visible.length) {
    lines.push(`... (${matches.length - visible.length} symbols omitted; refine query or increase limit)`);
  }

  return {
    file,
    symbol_count: matches.length,
    content: lines.join('\n'),
  };
}

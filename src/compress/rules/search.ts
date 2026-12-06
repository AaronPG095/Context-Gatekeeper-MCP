import type { OutputLine } from '../../store/artifacts.js';

const MAX_PER_FILE = 5;
const MAX_MATCHES = 30;
const MAX_LINE_CHARS = 180;
const FILE_MATCH_RE = /^((?:[A-Za-z]:[\\/])?[^:]+):(?:(\d+(?::\d+)?):)?(.*)$/;
const NUMBERED_MATCH_RE = /^(\d+):(?:(\d+):)?(.*)$/;

function capLine(text: string): string {
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS - 3)}...` : text;
}

export function compressSearch(lines: OutputLine[], exitCode: number, maxChars?: number): string {
  const grouped = new Map<string, Array<{ raw: string; detail: string }>>();
  const diagnostics: string[] = [];
  let matches = 0;
  let shown = 0;

  for (const { stream, text } of lines) {
    const raw = text.trimEnd();
    if (!raw.trim()) continue;
    if (stream === 'stderr') {
      if (diagnostics.length < MAX_PER_FILE) diagnostics.push(capLine(raw));
      continue;
    }

    const numbered = NUMBERED_MATCH_RE.exec(raw);
    const match = numbered ? null : FILE_MATCH_RE.exec(raw);
    const file = match?.[1] ?? '';
    const detail = match ? (match[2] ? `${match[2]}:${match[3]}` : match[3]) : raw;
    matches += 1;
    if (shown >= MAX_MATCHES) continue;
    const group = grouped.get(file) ?? [];
    if (group.length >= MAX_PER_FILE) continue;
    group.push({ raw: capLine(raw), detail: capLine(`  ${detail}`) });
    grouped.set(file, group);
    shown += 1;
  }

  const out = [`[search] exit=${exitCode} (${matches} ${matches === 1 ? 'match' : 'matches'})`];
  for (const [file, group] of grouped) {
    if (file) out.push(capLine(`${file}:`));
    out.push(...group.map(({ detail }) => detail));
  }
  if (matches > shown) out.push(`... (${matches - shown} matches omitted; use fetch_chunk)`);
  if (diagnostics.length) out.push('Diagnostics:', ...diagnostics);
  const summary = out.join('\n');
  if (maxChars !== undefined && summary.length > maxChars) {
    return [...Array.from(grouped.values()).flatMap((group) => group.map(({ raw }) => raw)), ...diagnostics].join('\n');
  }
  return summary;
}

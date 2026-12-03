import type { OutputLine } from '../../store/artifacts.js';

const NOT_OK_RE = /^\s*not ok\s+\d+\s+-\s+.+/;
const TAP_TOTAL_RE =
  /^#\s+(?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/;
const DIAG_FIELD_RE = /^\s*(?:error|code|actual|expected|operator|stack):/;

/**
 * Compresses `node --test` TAP output by folding passing subtests and YAML
 * metadata while preserving `not ok` failures, key diagnostic fields, and
 * `# tests` / `# pass` / `# fail` totals.
 */
export function compressNodeTest(lines: OutputLine[], exitCode: number): string {
  const failures: string[] = [];
  const totals: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const text = lines[i].text.trimEnd();
    const trimmed = text.trim();
    if (!trimmed) continue;

    if (NOT_OK_RE.test(text)) {
      if (failures.length < 25) {
        failures.push(`L${lineNo}: ${trimmed}`);
        let diagCount = 0;
        for (let j = i + 1; j < lines.length && j <= i + 25 && diagCount < 6; j += 1) {
          const next = lines[j].text.trimEnd();
          if (/^\s*(?:ok|not ok)\s+\d+\s+-/.test(next) || /^#\s+tests\b/.test(next.trim())) {
            break;
          }
          if (DIAG_FIELD_RE.test(next)) {
            failures.push(`  L${j + 1}: ${next.trim()}`);
            diagCount += 1;
          }
        }
      }
      continue;
    }

    if (TAP_TOTAL_RE.test(trimmed)) {
      totals.push(trimmed);
    }
  }

  const out: string[] = [`[node-test] exit=${exitCode} raw_lines=${lines.length}`];
  if (failures.length > 0) {
    out.push('Failures:');
    for (const f of failures) out.push(`  ${f}`);
  }
  if (totals.length > 0) {
    out.push('Summary:');
    for (const t of totals.slice(-10)) out.push(`  ${t}`);
  } else if (failures.length === 0) {
    out.push(exitCode === 0 ? 'All tests passed.' : 'Tests failed (use fetch_chunk).');
  }
  return out.join('\n');
}

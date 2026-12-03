import type { OutputLine } from '../../store/artifacts.js';

const GO_NOISE_RE = /^\s*(?:===\s+(?:RUN|PAUSE|CONT)\b|---\s+PASS:)/;
const GO_FAIL_RE = /^(?:\s*---\s+FAIL:|FAIL\b|panic:)/;
const GO_DIAG_RE = /\.go:\d+(?::\d+)?:/;
const GO_OK_PKG_RE = /^ok\s+\S+/;

/**
 * Compresses `go test` / `go vet` / `go build` output by folding `=== RUN` and
 * `--- PASS:` chatter while preserving `--- FAIL:`, compiler/vet diagnostics,
 * panics, and package `ok`/`FAIL` summaries.
 */
export function compressGo(lines: OutputLine[], exitCode: number): string {
  const diagnostics: string[] = [];
  const okPackages: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const text = lines[i].text.trimEnd();
    const trimmed = text.trim();
    if (!trimmed || GO_NOISE_RE.test(text)) continue;

    if (GO_FAIL_RE.test(trimmed) || GO_DIAG_RE.test(trimmed)) {
      if (diagnostics.length < 40) {
        diagnostics.push(`L${lineNo}: ${trimmed}`);
      }
      continue;
    }

    if (GO_OK_PKG_RE.test(trimmed)) {
      okPackages.push(trimmed);
    }
  }

  const out: string[] = [`[go] exit=${exitCode} raw_lines=${lines.length}`];
  if (diagnostics.length > 0) {
    out.push(`Diagnostics (${diagnostics.length}):`);
    for (const d of diagnostics) out.push(`  ${d}`);
  }
  if (okPackages.length > 0) {
    if (okPackages.length > 10 && diagnostics.length === 0) {
      out.push(`Passed: ${okPackages.length} packages`);
    } else {
      out.push('Packages:');
      for (const p of okPackages.slice(0, 10)) out.push(`  ${p}`);
      if (okPackages.length > 10) {
        out.push(`  ... (+${okPackages.length - 10} more packages)`);
      }
    }
  } else if (diagnostics.length === 0) {
    out.push(exitCode === 0 ? 'Go command succeeded.' : 'Go command failed (use fetch_chunk).');
  }
  return out.join('\n');
}

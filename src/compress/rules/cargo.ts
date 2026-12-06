import type { OutputLine } from '../../store/artifacts.js';

const CARGO_PROGRESS_RE = /^\s*(?:Compiling|Checking|Downloading|Downloaded|Fresh|Finished|Running)(?=\s)/;
const PASSING_TEST_RE = /^test .+ \.\.\. ok$/;

/** Drops Cargo progress and passing test chatter while retaining diagnostic context. */
export function compressCargo(lines: OutputLine[], exitCode: number): string {
  const summary = lines
    .map((line) => line.text.trimEnd())
    .filter((text) => text.trim() && !CARGO_PROGRESS_RE.test(text) && !PASSING_TEST_RE.test(text))
    .join('\n');

  return summary || (exitCode === 0 ? '' : `[cargo] exit=${exitCode} (see fetch_chunk)`);
}

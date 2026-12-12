import { runCommand } from '../compress/runner.js';

/** Execute an explicit local verifier with the same bounded command runner used by run_compact. */
export async function runVerifier(command: string, cwd: string): Promise<void> {
  if (!command.trim()) throw new Error('verify_command must not be empty.');
  const result = await runCommand(command, { cwd, boundedCapture: true });
  try {
    if (result.exitCode !== 0) {
      const evidence = result.capture?.summarize(result.exitCode) ?? result.lines.map(({ text }) => text).join('\n');
      throw new Error(`Verification command failed with exit code ${result.exitCode}.${evidence ? `\n${evidence}` : ''}`);
    }
  } finally {
    result.capture?.dispose();
  }
}

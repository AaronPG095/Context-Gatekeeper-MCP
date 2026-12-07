import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compressOutput } from '../src/compress/registry.js';
import { runCommand } from '../src/compress/runner.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { runCompact } from '../src/tools/run-compact.js';

const execute = promisify(execFile);
export const MIN_CAPTURE_RSS_REDUCTION_PCT = 40;
export const CAPTURE_FIXTURE_LINES = 1024 * 128 + 4;

// 64 MiB of 512-byte lines plus four evidence lines. Respect pipe backpressure
// so the fixture process has the same small footprint in both benchmark modes.
export const CAPTURE_FIXTURE = `
const write = (stream, data) => new Promise((resolve, reject) =>
  stream.write(data, (error) => error ? reject(error) : resolve()));
await write(process.stdout, '\\x1b[31m0%\\rhead evidence\\x1b[0m\\r\\n');
const utf8 = Buffer.from('error: split ☃ evidence\\r\\n');
const split = utf8.indexOf(0xe2) + 1;
await write(process.stderr, utf8.subarray(0, split));
await new Promise((resolve) => setTimeout(resolve, 20));
await write(process.stderr, utf8.subarray(split));
for (let block = 0; block < 1024; block += 1) {
  const rows = [];
  for (let row = 0; row < 128; row += 1) {
    const label = block === 513 && row === 0 ? 'failure: interior diagnostic ' : 'fixture ';
    rows.push((label + block + ':' + row + ' ').padEnd(511, 'evidence '.repeat(60)) + '\\n');
  }
  await write(block % 2 === 0 ? process.stdout : process.stderr, rows.join(''));
}
await write(process.stdout, 'tailstdout unique evidence\\n');
await write(process.stderr, 'tailstderr unique evidence');
process.exitCode = 7;
`;

async function measureWorker(mode: 'buffered' | 'bounded', fixture: string, dbPath: string): Promise<void> {
  const db = openDatabase(dbPath);
  try {
    const store = new ArtifactStore(db);
    const command = 'capture-fixture';
    const argv = [process.execPath, fixture];
    let artifactId: string;
    if (mode === 'bounded') {
      artifactId = (await runCompact(store, { command, argv })).artifact_id;
    } else {
      const result = await runCommand(command, { argv });
      const compressed = compressOutput(command, result.lines, result.exitCode);
      artifactId = store.saveArtifact({ ...result, summaryText: compressed.summary, rule: compressed.rule }).id;
    }
    const artifact = store.getArtifact(artifactId);
    if (artifact?.raw_lines !== CAPTURE_FIXTURE_LINES || artifact.exit_code !== 7 ||
      store.searchLines(artifactId, 'tailstderr', { contextLines: 0 }).length !== 1) {
      throw new Error(`The ${mode} capture did not ingest the complete fixture`);
    }
    console.log(process.resourceUsage().maxRSS);
  } finally {
    db.close();
  }
}

export async function runCaptureBenchmark() {
  const directory = mkdtempSync(join(tmpdir(), 'cgk-capture-bench-'));
  try {
    const fixture = join(directory, 'emit.mjs');
    writeFileSync(fixture, CAPTURE_FIXTURE);
    const measure = async (mode: 'buffered' | 'bounded') => {
      const { stdout } = await execute(process.execPath, [
        '--no-warnings', '--import', 'tsx', fileURLToPath(import.meta.url),
        '--worker', mode, fixture, join(directory, `${mode}.db`),
      ], { timeout: 90_000 });
      const rss = Number(stdout.trim());
      if (!Number.isFinite(rss) || rss <= 0) throw new Error(`Invalid RSS measurement for ${mode}: ${stdout}`);
      return rss;
    };

    const bufferedKiB = await measure('buffered');
    const boundedKiB = await measure('bounded');
    const reductionPct = 100 * (1 - boundedKiB / bufferedKiB);
    return { bufferedKiB, boundedKiB, reductionPct, passed: reductionPct >= MIN_CAPTURE_RSS_REDUCTION_PCT };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--worker' && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [, , , mode, fixture, dbPath] = process.argv;
  if ((mode !== 'buffered' && mode !== 'bounded') || !fixture || !dbPath) {
    throw new Error('Expected capture benchmark worker mode, fixture, and database path');
  }
  await measureWorker(mode, fixture, dbPath);
}

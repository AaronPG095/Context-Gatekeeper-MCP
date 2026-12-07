import { afterEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { fetchChunk } from '../src/tools/fetch-chunk.js';
import { runCompact } from '../src/tools/run-compact.js';

describe('runCompact + fetchChunk integration', () => {
  const dbs: Array<ReturnType<typeof openDatabase>> = [];

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
  });

  it('applies the same character budget with and without a line-count override', () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new ArtifactStore(db);
    const rows = ['x'.repeat(4_000), 'y'.repeat(4_000), 'needle ' + 'z'.repeat(8_000)];
    const artifact = store.saveArtifact({
      command: 'sample',
      cwd: '.',
      exitCode: 0,
      durationMs: 0,
      lines: rows.map((text) => ({ stream: 'stdout', text })),
      summaryText: '',
    });
    const range = { artifact_id: artifact.id, line_range: '1-3' };
    for (const max_lines of [undefined, 3]) {
      const request = { ...range, max_lines };
      const page = fetchChunk(store, request);
      expect(page).toMatchObject({ returned_lines: 2, truncated: true });
      expect(page.content.length).toBeLessThanOrEqual(12_000);
      expect(page.content).toContain(` L1: ${rows[0]}\n L2: ${rows[1]}\n`);
      const next = fetchChunk(store, { ...request, cursor: page.continuation });
      expect(next.content).toBe(` L3: ${rows[2]}`);
      expect(next.truncated).toBeUndefined();
    }
    expect(fetchChunk(store, { artifact_id: artifact.id, query: 'needle' }).content).toContain(rows[2]);
    expect(fetchChunk(store, { artifact_id: artifact.id }).continuation).toBeDefined();
  });

  it('executes a real command and retrieves exact chunks via query and line_range', async () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new ArtifactStore(db);

    const cmd =
      'node -e "for (let i = 1; i <= 30; i++) console.log(i === 17 ? \'ERR_NEEDLE: boom at step 17\' : \'ok line \' + i)"';
    const compact = await runCompact(store, { command: cmd });

    expect(compact.exit_code).toBe(0);
    expect(compact.raw_lines).toBe(30);
    expect(compact.artifact_id).toMatch(/^art_[0-9a-f]{8}$/);

    const byQuery = fetchChunk(store, {
      artifact_id: compact.artifact_id,
      query: 'ERR_NEEDLE',
      context_lines: 1,
    });
    expect(byQuery.mode).toBe('fts_query');
    expect(byQuery.content).toContain('*L17: ERR_NEEDLE: boom at step 17');
    expect(byQuery.content).toContain(' L16: ok line 16');
    expect(byQuery.content).toContain(' L18: ok line 18');

    const byRange = fetchChunk(store, {
      artifact_id: compact.artifact_id,
      line_range: '1..3',
    });
    expect(byRange.mode).toBe('line_range');
    expect(byRange.returned_lines).toBe(3);
    expect(byRange.content).toContain('L1: ok line 1');
  });

  it('returns delta-only summary on repeat runCompact calls for the same command and cwd', async () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new ArtifactStore(db);

    const cmd = 'node -e "console.log(\'error TS100: failA\'); console.log(\'ok line\')"';
    const first = await runCompact(store, { command: cmd });
    expect(first.is_delta).toBeUndefined();
    expect(first.summary).toContain('error TS100: failA');

    const second = await runCompact(store, { command: cmd });
    expect(second.is_delta).toBe(true);
    expect(second.prev_artifact_id).toBe(first.artifact_id);
    expect(second.summary).toContain(`[delta vs ${first.artifact_id}] No change`);
  });

  it('enforces max_lines safety cap on wide line_range reads and preserves delta on clean short outputs', async () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new ArtifactStore(db);

    const bigCmd = 'node -e "for (let i = 1; i <= 200; i++) console.log(\'row-\' + i)"';
    const bigRes = await runCompact(store, { command: bigCmd });

    const capped = fetchChunk(store, {
      artifact_id: bigRes.artifact_id,
      line_range: '1-200',
    });
    expect(capped.returned_lines).toBe(120);
    expect(capped.truncated).toBe(true);
    expect(capped.continuation).toBeDefined();
    expect(fetchChunk(store, {
      artifact_id: bigRes.artifact_id,
      line_range: '1-200',
      cursor: capped.continuation,
    })).toMatchObject({ returned_lines: 80, content: expect.stringMatching(/^ L121: row-121\n/) });

    const uncapped = fetchChunk(store, {
      artifact_id: bigRes.artifact_id,
      line_range: '1-200',
      max_lines: 200,
    });
    expect(uncapped.returned_lines).toBe(200);
    expect(uncapped.truncated).toBeUndefined();

    const nanFallback = fetchChunk(store, {
      artifact_id: bigRes.artifact_id,
      line_range: '1-200',
      max_lines: Number.NaN,
    });
    expect(nanFallback.returned_lines).toBe(120);

    const shortCmd = 'node -e "console.log(\'[main 1a2b3c4] commit msg\'); console.log(\'1 file changed\')"';
    const s1 = await runCompact(store, { command: shortCmd });
    expect(s1.summary).toBe('[main 1a2b3c4] commit msg\n1 file changed');
    const s2 = await runCompact(store, { command: shortCmd });
    expect(s2.is_delta).toBe(true);
    expect(s2.summary).toContain(`[delta vs ${s1.artifact_id}] No change`);
  });

  it('inlines matching FTS5 lines in the first response when query is provided', async () => {
    const db = openDatabase(':memory:');
    dbs.push(db);
    const store = new ArtifactStore(db);

    const cmd =
      'node -e "for (let i = 1; i <= 240; i++) console.log(i === 113 ? \'PILOTDIAGNOSTIC checksum=ember-cobalt-417\' : \'Build step \' + i)"';
    const first = await runCompact(store, { command: cmd, query: 'PILOTDIAGNOSTIC' });
    expect(first.summary).toContain('[matches query="PILOTDIAGNOSTIC"');
    expect(first.summary).toContain('*L113: PILOTDIAGNOSTIC checksum=ember-cobalt-417');

    // Repeat run with query still returns inline matches rather than suppressing via delta.
    const second = await runCompact(store, { command: cmd, query: 'PILOTDIAGNOSTIC' });
    expect(second.is_delta).toBeUndefined();
    expect(second.summary).toContain('*L113: PILOTDIAGNOSTIC checksum=ember-cobalt-417');
  });
});

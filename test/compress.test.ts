import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { describe, expect, it, vi } from 'vitest';
import {
  createDotnetBuildFixture,
  createGitDiffFixture,
  createVitestFixture,
} from '../benchmarks/fixtures.js';
import { compressOutput, selectRule } from '../src/compress/registry.js';
import * as runner from '../src/compress/runner.js';
import { ArtifactStore } from '../src/store/artifacts.js';
import { openDatabase } from '../src/store/db.js';
import { fetchChunk } from '../src/tools/fetch-chunk.js';
import { runCompact } from '../src/tools/run-compact.js';

describe('stripAnsi', () => {
  it('strips ANSI CSI/SGR codes and resolves carriage-return progress', () => {
    const raw = '\u001b[31mError\u001b[0m\r\n10%\r50%\r100% Done';
    expect(runner.stripAnsi(raw)).toBe('Error\n100% Done');
  });
});

describe('noisy failure and rerun recovery', () => {
  it.each([
    { makeFixture: createDotnetBuildFixture, rule: 'dotnet', before: 'CS1002', after: 'CS1003' },
    { makeFixture: createVitestFixture, rule: 'vitest', before: 'expired JWT', after: 'revoked JWT' },
  ])('compacts $rule and keeps raw evidence accessible for both runs', async ({ makeFixture, rule, before, after }) => {
    const fixture = makeFixture();
    const omitted = fixture.lines[10].text;
    const rerunLines = fixture.lines.map((line) => ({ ...line, text: line.text.replace(before, after) }));
    const db = openDatabase(':memory:');
    const store = new ArtifactStore(db);
    const execution = vi.spyOn(runner, 'runCommand');
    try {
      const results = [];
      for (const lines of [fixture.lines, rerunLines]) {
        execution.mockResolvedValueOnce({
          command: fixture.command, cwd: process.cwd(), exitCode: fixture.exitCode, durationMs: 1, lines,
        });
        const result = await runCompact(store, { command: fixture.command });
        expect(result).toMatchObject({ rule, exit_code: fixture.exitCode });
        const baseline = lines.map((line) => line.text).join('\n');
        expect(encode(result.summary).length).toBeLessThanOrEqual(encode(baseline).length * 0.75);
        expect(result.summary).not.toContain(omitted);
        results.push(result);
      }

      const [failure, rerun] = results;
      for (const diagnostic of fixture.requiredSubstrings) {
        expect(failure.summary).toContain(diagnostic);
      }
      expect(rerun).toMatchObject({ is_delta: true, prev_artifact_id: failure.artifact_id });
      expect(rerun.summary).toContain('New (');
      expect(rerun.summary).toContain(after);
      for (const result of results) {
        const chunk = fetchChunk(store, { artifact_id: result.artifact_id, line_range: '11..11' });
        expect(chunk.content).toBe(` L11: ${omitted}`);
      }
      expect(execution).toHaveBeenCalledTimes(2);
    } finally {
      execution.mockRestore();
      db.close();
    }
  });
});

describe('compressOutput', () => {
  it('compresses passing cargo test output to the test result', () => {
    const result = 'test result: ok. 1 passed; 0 failed; 0 ignored';
    expect(compressOutput('cargo test', [
      { stream: 'stderr', text: '   Compiling app v0.1.0' },
      { stream: 'stderr', text: '    Finished `test` profile in 0.50s' },
      { stream: 'stderr', text: '     Running unittests src/lib.rs' },
      { stream: 'stdout', text: 'test tests::passes ... ok' },
      { stream: 'stdout', text: result },
    ], 0)).toEqual({ rule: 'cargo', summary: result });
  });

  it('keeps test failures, panic details, and totals from cargo test', () => {
    const failure = [
      'test tests::rejects_invalid_input ... FAILED',
      'failures:',
      '---- tests::rejects_invalid_input stdout ----',
      "thread 'tests::rejects_invalid_input' panicked at src/lib.rs:10:5:",
      'assertion failed: input.is_valid()',
      'failures:',
      '    tests::rejects_invalid_input',
      'test result: FAILED. 1 passed; 1 failed',
    ];
    expect(compressOutput('cargo test --workspace', [
      { stream: 'stderr', text: '     Running unittests src/lib.rs' },
      { stream: 'stdout', text: 'test tests::passes ... ok' },
      ...failure.map((text) => ({ stream: 'stdout' as const, text })),
    ], 101)).toEqual({ rule: 'cargo', summary: failure.join('\n') });
  });

  it.each([
    ['cargo build', '   Compiling app v0.1.0', 'error[E0308]: mismatched types', 101],
    ['cargo +stable clippy', '    Checking app v0.1.0', 'warning: redundant closure', 0],
  ])('keeps diagnostics and source locations from %s', (command, progress, diagnostic, exitCode) => {
    const location = ' --> src/lib.rs:2:5';
    expect(compressOutput(command, [
      { stream: 'stderr', text: ' Downloading crates ...' },
      { stream: 'stderr', text: '       Fresh dependency v1.0.0' },
      { stream: 'stderr', text: progress },
      { stream: 'stderr', text: diagnostic },
      { stream: 'stderr', text: location },
    ], exitCode)).toEqual({ rule: 'cargo', summary: `${diagnostic}\n${location}` });
  });

  it('selects cargo check without matching unrelated commands', () => {
    expect(selectRule('cargo.exe check --workspace')).toBe('cargo');
    expect(selectRule('cargo metadata')).toBe('generic');
    expect(selectRule('cargo check && git status')).toBe('generic');
  });

  it('classifies search commands and reports no-match exits without diagnostics', () => {
    for (const command of ['rg -n error', 'git --no-pager grep error', 'Select-String error *.ts']) {
      expect(compressOutput(command, [{ stream: 'stdout', text: ' ' }], 1)).toEqual({
        rule: 'search',
        summary: '[search] exit=1 (0 matches)',
      });
    }
    expect(selectRule('rg error; git status')).toBe('generic');
    expect(selectRule('echo "git grep error"')).toBe('generic');
    const result = compressOutput('git grep error', [
      { stream: 'stdout', text: 'src/a.ts:error in source' },
      { stream: 'stderr', text: 'warning: search diagnostic' },
    ], 2);
    expect(result.summary).toContain('src/a.ts:');
    expect(result.summary).toContain('Diagnostics:\nwarning: search diagnostic');
    expect(result.summary.match(/error in source/g)).toHaveLength(1);
  });

  it('groups search output and caps matches by file, total, and line length', () => {
    const lines = Array.from({ length: 42 }, (_, index) => {
      const file = (index % 7) + 1;
      const match = Math.floor(index / 7) + 1;
      return { stream: 'stdout' as const, text: `C:\\repo\\f${file}.ts:${match}:error ${'x'.repeat(250)}` };
    });
    const { summary } = compressOutput('rg -n error', lines, 0);
    const outputLines = summary.split('\n');
    expect(outputLines[1]).toBe('C:\\repo\\f1.ts:');
    expect(outputLines[7]).toBe('C:\\repo\\f2.ts:');
    expect(outputLines.filter((line) => /^  \d+:error/.test(line))).toHaveLength(30);
    expect(outputLines.every((line) => line.length <= 180)).toBe(true);
    expect(summary).toContain('(12 matches omitted; use fetch_chunk)');
    expect(summary).not.toContain('Diagnostics');

    const tinyMatches = Array.from({ length: 6 }, (_, index) => ({
      stream: 'stdout' as const, text: `a:${index + 1}:x`,
    }));
    expect(compressOutput('rg x', tinyMatches, 0).summary.split('\n')).toEqual(
      tinyMatches.slice(0, 5).map((line) => line.text),
    );
  });

  it('prevents inflation through exactly 8,000 clean characters, including over 25 lines', () => {
    const lines = Array.from({ length: 30 }, (_, index) => ({
      stream: 'stdout' as const,
      text: index === 29 ? 'x'.repeat(8_000 - 29 * 2) : 'x',
    }));
    const raw = lines.map((line) => line.text).join('\n');
    expect(raw).toHaveLength(8_000);
    const diagnostic = [{ stream: 'stdout' as const, text: `error ${'y'.repeat(7_994)}` }];
    expect(compressOutput('custom-cli', diagnostic, 0).summary).toBe(diagnostic[0].text);
    const manyShort = lines.map((line, index) => ({ ...line, text: String(index) }));
    expect(compressOutput('custom-cli', manyShort, 0).summary).toBe(
      manyShort.map((line) => line.text).join('\n'),
    );
    expect(compressOutput('custom-cli', [], 0).summary).toBe('');
  });

  it('compresses dotnet build while preserving errors and deduping warnings', () => {
    const fixture = createDotnetBuildFixture();
    const res = compressOutput(fixture.command, fixture.lines, fixture.exitCode);
    expect(res.rule).toBe('dotnet');
    expect(res.summary).toContain('CS1002');
    expect(res.summary).toContain('CS0246');
    expect(res.summary).toContain('CS0168 x20');
    expect(res.summary).toContain('Build FAILED.');
    expect(res.summary).not.toContain('Restored C:\\repo\\src\\Module1\\');
  });

  it('compresses vitest output while keeping failing test names and totals', () => {
    const fixture = createVitestFixture();
    const res = compressOutput(fixture.command, fixture.lines, fixture.exitCode);
    expect(res.rule).toBe('vitest');
    expect(res.summary).toContain('rejects expired JWT token');
    expect(res.summary).toContain('evicts oldest artifacts past limit');
    expect(res.summary).toContain('Test Files  2 failed | 8 passed (10)');
    expect(res.summary).not.toContain('handles scenario #1');
  });

  it('compresses git diff by collapsing lockfiles and keeping small source hunks', () => {
    const fixture = createGitDiffFixture();
    const res = compressOutput(fixture.command, fixture.lines, fixture.exitCode);
    expect(res.rule).toBe('git');
    expect(res.summary).toContain('package-lock.json +180/-0');
    expect(res.summary).toContain('[lockfile collapsed]');
    expect(res.summary).toContain('src/tools/run-compact.ts +1/-1');
    expect(res.summary).toContain('const timeoutMs = input.timeoutMs ?? 120_000;');
  });

  it('falls back to generic compressor and deduplicates repeated lines', () => {
    const lines = [
      { stream: 'stdout' as const, text: 'heartbeat ok' },
      { stream: 'stdout' as const, text: 'heartbeat ok' },
      { stream: 'stdout' as const, text: 'heartbeat ok' },
      { stream: 'stderr' as const, text: 'Fetching https://example.com/pkg failed: 404' },
      { stream: 'stderr' as const, text: 'fatal: connection refused' },
    ];
    const res = compressOutput('custom-cli --watch', lines, 1);
    expect(res.rule).toBe('generic');
    expect(res.summary).toContain('heartbeat ok (x3)');
    expect(res.summary).toContain('Fetching https://example.com/pkg failed: 404');
    expect(res.summary).toContain('fatal: connection refused');
  });

  it('compresses tsc, eslint, pytest, and folds large JSON arrays', () => {
    const tscRes = compressOutput(
      'npx tsc --noEmit',
      [
        { stream: 'stdout', text: 'src/a.ts(10,3): error TS2345: Bad arg' },
        { stream: 'stdout', text: 'src/b.ts(20,5): error TS2345: Bad arg 2' },
        { stream: 'stdout', text: 'Found 2 errors in 2 files.' },
      ],
      2,
    );
    expect(tscRes.rule).toBe('tsc');
    expect(tscRes.summary).toContain('TS2345 x2');
    expect(tscRes.summary).toContain('Found 2 errors');

    const lintRes = compressOutput(
      'npx eslint src',
      [
        { stream: 'stdout', text: 'C:\\repo\\src\\a.ts' },
        { stream: 'stdout', text: '  4:9  error  Unexpected any  @typescript-eslint/no-explicit-any' },
        { stream: 'stdout', text: '  8:1  warning  Unused var  no-unused-vars' },
        { stream: 'stdout', text: '  9:1  warning  Unused var  no-unused-vars' },
        { stream: 'stdout', text: '✖ 3 problems (1 error, 2 warnings)' },
      ],
      1,
    );
    expect(lintRes.rule).toBe('eslint');
    expect(lintRes.summary).toContain('@typescript-eslint/no-explicit-any');
    expect(lintRes.summary).toContain('no-unused-vars x2');

    const pytestRes = compressOutput(
      'pytest -q',
      [
        { stream: 'stdout', text: '....' },
        { stream: 'stdout', text: 'FAILED tests/test_auth.py::test_expired - AssertionError' },
        { stream: 'stdout', text: 'E   assert 401 == 200' },
        { stream: 'stdout', text: '=== 1 failed, 12 passed in 0.41s ===' },
      ],
      1,
    );
    expect(pytestRes.rule).toBe('pytest');
    expect(pytestRes.summary).toContain('test_expired');
    expect(pytestRes.summary).toContain('1 failed, 12 passed');

    const jsonItems = Array.from({ length: 10 }, (_, i) => ({ id: i, name: `item-${i}` }));
    const jsonRes = compressOutput(
      'gh api /repos/a/b/issues',
      [{ stream: 'stdout', text: JSON.stringify(jsonItems, null, 2) }],
      0,
    );
    expect(jsonRes.rule).toBe('json');
    expect(jsonRes.summary).toContain('Folded JSON array: 10 items');
    expect(jsonRes.summary).toContain('Schema: {"id":number, "name":string}');
  });

  it('avoids wrapper bloat on short clean generic outputs', () => {
    const shortLines = [
      { stream: 'stdout' as const, text: 'Created plan: docs/plans/Foo.plan.md' },
      { stream: 'stdout' as const, text: 'Ticket set to Doing: local://FOO:1' },
    ];
    const res = compressOutput('adw new "Foo"', shortLines, 0);
    expect(res.rule).toBe('generic');
    expect(res.summary).toBe(
      'Created plan: docs/plans/Foo.plan.md\nTicket set to Doing: local://FOO:1',
    );
    expect(res.summary).not.toContain('[generic]');
    expect(res.summary).not.toContain('L1:');
  });

  it('prevents quoted args and mixed shell chains from misclassifying rules', () => {
    expect(
      selectRule(
        'adw tick plan.md "AC1" --verify-cmd "npm test"; if ($LASTEXITCODE -eq 0) { adw pack plan.md --test }',
      ),
    ).toBe('generic');
    expect(
      selectRule(
        'npm run typecheck; if ($LASTEXITCODE -eq 0) { adw tick plan.md "AC1"; git commit -m "feat: x"; git push }',
      ),
    ).toBe('generic');
    expect(selectRule('Set-Location "C:\\repo"; npm test')).toBe('vitest');
    expect(selectRule('tsc -p tsconfig.a.json && tsc -p tsconfig.b.json')).toBe('tsc');
  });

  it.each([
    ['$env:PATH = "C:\\Program Files\\Go\\bin;" + $env:PATH; go test -v ./...', 'go'],
    ['powershell -NoProfile -Command "Stop-Process -Name TokenHUD -Force; Start-Sleep -Milliseconds 300; dotnet build TokenHud.slnx"', 'dotnet'],
    ['cmd /c "git status -s"', 'git'],
    ["PowerShell.exe -c 'go test -v ./...'", 'go'],
    ['cmd.exe /C "set MODE=test && git status -s"', 'git'],
    ['export MODE=test; go test -v ./...', 'go'],
    ['cmd /c "git status -s" && echo "done"', 'generic'],
  ])('selects the compressor for %s', (command, rule) => {
    expect(selectRule(command)).toBe(rule);
  });

  it('caps total inline diff lines across multi-file git diffs', () => {
    const lines: Array<{ stream: 'stdout'; text: string }> = [];
    for (let f = 1; f <= 6; f += 1) {
      lines.push({ stream: 'stdout', text: `diff --git a/src/f${f}.ts b/src/f${f}.ts` });
      lines.push({ stream: 'stdout', text: '@@ -1,20 +1,20 @@' });
      for (let k = 1; k <= 20; k += 1) {
        lines.push({ stream: 'stdout', text: `+export const v${f}_${k} = ${k};` });
      }
    }
    const res = compressOutput('git diff main...HEAD', lines, 0);
    expect(res.rule).toBe('git');
    expect(res.summary).toContain('src/f1.ts +20/-0');
    expect(res.summary).toContain('+export const v1_1 = 1;');
    expect(res.summary).toContain('src/f6.ts +20/-0');
    expect(res.summary).toContain('[large diff collapsed; use fetch_chunk]');
  });

  it('matches Windows npm.cmd, node tsc, and git global-flag invocations without inflating short exit=0 outputs', () => {
    expect(selectRule('npm.cmd test')).toBe('vitest');
    expect(selectRule('pnpm.cmd run test')).toBe('vitest');
    expect(selectRule('node node_modules/typescript/bin/tsc --noEmit --listFiles')).toBe('tsc');
    expect(selectRule('git --no-pager -C C:\\repo diff ba5cae5 640a31f')).toBe('git');
    expect(selectRule('git.exe --no-pager status')).toBe('git');

    const shortClean = [
      { stream: 'stdout' as const, text: 'On branch main' },
      { stream: 'stdout' as const, text: 'nothing to commit, working tree clean' },
    ];
    const gitStatus = compressOutput('git --no-pager status', shortClean, 0);
    expect(gitStatus.rule).toBe('git');
    expect(gitStatus.summary).toBe('On branch main\nnothing to commit, working tree clean');
  });

  it('compresses node --test TAP output, go test output, git diff char cap, and gh run view logs', () => {
    const tapRes = compressOutput(
      'node --test scripts/ticket.test.mjs',
      [
        { stream: 'stdout', text: 'TAP version 13' },
        { stream: 'stdout', text: 'ok 1 - passing test one' },
        { stream: 'stdout', text: '  ---' },
        { stream: 'stdout', text: '  duration_ms: 12.4' },
        { stream: 'stdout', text: '  ...' },
        { stream: 'stdout', text: 'not ok 2 - failing test two' },
        { stream: 'stdout', text: '  ---' },
        { stream: 'stdout', text: '  error: expected 1 to equal 2' },
        { stream: 'stdout', text: '  ...' },
        { stream: 'stdout', text: '# tests 2' },
        { stream: 'stdout', text: '# pass 1' },
        { stream: 'stdout', text: '# fail 1' },
      ],
      1,
    );
    expect(tapRes.rule).toBe('node-test');
    expect(tapRes.summary).toContain('not ok 2 - failing test two');
    expect(tapRes.summary).toContain('error: expected 1 to equal 2');
    expect(tapRes.summary).toContain('# fail 1');
    expect(tapRes.summary).not.toContain('passing test one');

    const goRes = compressOutput(
      'go test -v ./...',
      [
        { stream: 'stdout', text: '=== RUN   TestOk' },
        { stream: 'stdout', text: '--- PASS: TestOk (0.00s)' },
        { stream: 'stdout', text: '=== RUN   TestBroken' },
        { stream: 'stdout', text: '    auth_test.go:42: expected 200, got 401' },
        { stream: 'stdout', text: '--- FAIL: TestBroken (0.01s)' },
        { stream: 'stdout', text: 'FAIL\texample.com/pkg\t0.021s' },
        { stream: 'stdout', text: 'ok  \texample.com/okpkg\t0.010s' },
      ],
      1,
    );
    expect(goRes.rule).toBe('go');
    expect(goRes.summary).toContain('auth_test.go:42: expected 200, got 401');
    expect(goRes.summary).toContain('--- FAIL: TestBroken');
    expect(goRes.summary).not.toContain('--- PASS: TestOk');

    const longLine = 'x'.repeat(260);
    const bigDiffLines: Array<{ stream: 'stdout'; text: string }> = [];
    for (let f = 1; f <= 4; f += 1) {
      bigDiffLines.push({ stream: 'stdout', text: `diff --git a/src/d${f}.ts b/src/d${f}.ts` });
      bigDiffLines.push({ stream: 'stdout', text: '@@ -1,5 +1,5 @@' });
      for (let k = 1; k <= 5; k += 1) {
        bigDiffLines.push({ stream: 'stdout', text: `+const s${f}_${k} = "${longLine}";` });
      }
    }
    const diffRes = compressOutput('git diff main...HEAD', bigDiffLines, 0);
    expect(diffRes.rule).toBe('git');
    expect(diffRes.summary).toContain('...');
    expect(diffRes.summary).toContain('[large diff collapsed; use fetch_chunk]');

    const ghRes = compressOutput(
      'gh run view 123 --log',
      [
        { stream: 'stdout', text: 'build\tRun tests\t2026-12-03T08:00:01.1234567Z step 1' },
        { stream: 'stdout', text: 'build\tRun tests\t2026-12-03T08:00:02.1234567Z step 2' },
        { stream: 'stdout', text: 'build\tRun tests\t2026-12-03T08:00:03.1234567Z step 3' },
      ],
      0,
    );
    expect(ghRes.rule).toBe('generic');
    expect(ghRes.summary).toBe('step 1\nstep 2\nstep 3');
  });
});

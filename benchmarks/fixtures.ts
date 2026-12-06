import type { OutputLine } from '../src/store/artifacts.js';

export interface BenchmarkFixture {
  name: string;
  command: string;
  exitCode: number;
  lines: OutputLine[];
  requiredSubstrings: string[];
}

function toLines(raw: string): OutputLine[] {
  return raw.split('\n').map((text) => ({ stream: 'stdout', text }));
}

export function createDotnetBuildFixture(): BenchmarkFixture {
  const rows: string[] = [
    'MSBuild version 17.11.9+a69bbaaf5 for .NET',
    '  Determining projects to restore...',
  ];
  for (let i = 1; i <= 40; i += 1) {
    rows.push(`  Restored C:\\repo\\src\\Module${i}\\Module${i}.csproj (in ${15 + i} ms).`);
  }
  for (let i = 1; i <= 120; i += 1) {
    rows.push(`  Module${i} -> C:\\repo\\src\\Module${i}\\bin\\Debug\\net10.0\\Module${i}.dll`);
    if (i % 6 === 0) {
      rows.push(
        `C:\\repo\\src\\Module${i}\\Service.cs(${i},12): warning CS0168: The variable 'unused' is declared but never used [C:\\repo\\src\\Module${i}\\Module${i}.csproj]`,
      );
    }
  }
  rows.push(
    `C:\\repo\\src\\Gatekeeper\\Indexer.cs(42,19): error CS1002: ; expected [C:\\repo\\src\\Gatekeeper\\Gatekeeper.csproj]`,
    `C:\\repo\\src\\Gatekeeper\\Parser.cs(88,25): error CS0246: The type or namespace name 'TreeNode' could not be found [C:\\repo\\src\\Gatekeeper\\Gatekeeper.csproj]`,
    '',
    'Build FAILED.',
    '',
    `C:\\repo\\src\\Gatekeeper\\Indexer.cs(42,19): error CS1002: ; expected [C:\\repo\\src\\Gatekeeper\\Gatekeeper.csproj]`,
    `C:\\repo\\src\\Gatekeeper\\Parser.cs(88,25): error CS0246: The type or namespace name 'TreeNode' could not be found [C:\\repo\\src\\Gatekeeper\\Gatekeeper.csproj]`,
    '    20 Warning(s)',
    '    2 Error(s)',
    'Time Elapsed 00:00:08.42',
  );

  return {
    name: 'dotnet build (verbose + 2 errors + 20 warnings)',
    command: 'dotnet build ContextGatekeeper.sln',
    exitCode: 1,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: ['CS1002', 'CS0246', 'CS0168', 'Build FAILED'],
  };
}

export function createVitestFixture(): BenchmarkFixture {
  const rows: string[] = [
    '',
    ' RUN  v3.1.4 C:/repo/Context-Gatekeeper-MCP',
    '',
  ];
  for (let f = 1; f <= 8; f += 1) {
    for (let t = 1; t <= 22; t += 1) {
      rows.push(` ✓ test/suite-${f}.test.ts > handles scenario #${t} (${t + 1}ms)`);
    }
  }
  rows.push(
    ' × test/auth.test.ts > rejects expired JWT token 14ms',
    '   → expected 401 to be 200',
    ' × test/store.test.ts > evicts oldest artifacts past limit 9ms',
    '   → expected 201 to be 200',
    '',
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯',
    '',
    ' FAIL  test/auth.test.ts > rejects expired JWT token',
    'AssertionError: expected 401 to be 200',
    ' ❯ test/auth.test.ts:44:21',
    '    at processTicksAndRejections (node:internal/process/task_queues:105:5)',
    '    at async runTest (node_modules/@vitest/runner/dist/index.js:901:11)',
    '',
    ' FAIL  test/store.test.ts > evicts oldest artifacts past limit',
    'AssertionError: expected 201 to be 200',
    ' ❯ test/store.test.ts:71:18',
    '    at processTicksAndRejections (node:internal/process/task_queues:105:5)',
    '',
    ' Test Files  2 failed | 8 passed (10)',
    '      Tests  2 failed | 176 passed (178)',
    '   Duration  1.92s',
  );

  return {
    name: 'vitest run (176 passing + 2 failing)',
    command: 'npx vitest run',
    exitCode: 1,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      'rejects expired JWT token',
      'evicts oldest artifacts past limit',
      'Test Files  2 failed | 8 passed (10)',
    ],
  };
}

export function createGitDiffFixture(): BenchmarkFixture {
  const rows: string[] = [
    'diff --git a/package-lock.json b/package-lock.json',
    'index 1111111..2222222 100644',
    '--- a/package-lock.json',
    '+++ b/package-lock.json',
    '@@ -100,4 +100,180 @@',
  ];
  for (let i = 1; i <= 180; i += 1) {
    rows.push(`+    "node_modules/pkg-${i}": { "version": "1.0.${i}", "integrity": "sha512-abcdef${i}" },`);
  }
  rows.push(
    'diff --git a/src/tools/run-compact.ts b/src/tools/run-compact.ts',
    'index 3333333..4444444 100644',
    '--- a/src/tools/run-compact.ts',
    '+++ b/src/tools/run-compact.ts',
    '@@ -12,3 +12,5 @@ export async function runCompact(',
    '+  const timeoutMs = input.timeoutMs ?? 120_000;',
    '-  const timeoutMs = 60_000;',
  );

  return {
    name: 'git diff (lockfile noise + source hunk)',
    command: 'git diff',
    exitCode: 0,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: ['package-lock.json', 'lockfile collapsed', 'src/tools/run-compact.ts'],
  };
}

export function createSearchFixture(): BenchmarkFixture {
  const files = ['auth', 'cache', 'config', 'database', 'http', 'queue', 'storage', 'worker'];
  const matches = [
    '  logger.error({ err }, "request failed");',
    '  return { error: "invalid input" };',
    '  const error = normalizeError(cause);',
    '  if (result.error) return result;',
    '  metrics.increment("request_error");',
    '  logger.error({ error }, "retry exhausted");',
    '  const errorCode = getErrorCode(cause);',
    '  span.setAttribute("error.type", errorCode);',
    '  throw new Error("unexpected response error");',
    '  response.error = formatError(cause);',
    '  emitter.emit("error", cause);',
    '  return errorResponse(503);',
  ];
  const rows = files.flatMap((file) =>
    matches.map((match, index) => `src/${file}.ts:${24 + index * 7}:${match}`),
  );

  return {
    name: 'rg (96 matches across 8 files)',
    command: 'rg -n error src',
    exitCode: 0,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      '[search]',
      '96 matches',
      'src/auth.ts:',
      'src/queue.ts:',
      '24:  logger.error',
      '66 matches omitted',
    ],
  };
}

export function createGoTestFixture(): BenchmarkFixture {
  const packages = ['cache', 'config', 'http', 'queue', 'storage', 'worker'];
  const cases = ['empty_input', 'default_options', 'custom_options', 'cancelled_context', 'timeout', 'retry'];
  const rows = packages.flatMap((pkg) => [
    '=== RUN   TestClient',
    ...cases.map((testCase) => `=== RUN   TestClient/${testCase}`),
    '--- PASS: TestClient (0.01s)',
    ...cases.map((testCase) => `    --- PASS: TestClient/${testCase} (0.00s)`),
    'PASS',
    `ok  \texample.com/relay/internal/${pkg}\t0.012s`,
  ]);
  rows.push(
    '=== RUN   TestRejectExpiredSession',
    '    session_test.go:84: expected status 401, got 200',
    '--- FAIL: TestRejectExpiredSession (0.00s)',
    'FAIL',
    'FAIL\texample.com/relay/internal/auth\t0.009s',
    'FAIL',
  );

  return {
    name: 'go test (verbose subtests + 1 failure)',
    command: 'go test -v ./...',
    exitCode: 1,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      '[go]',
      '--- FAIL: TestRejectExpiredSession',
      'session_test.go:84: expected status 401, got 200',
      'FAIL\texample.com/relay/internal/auth',
    ],
  };
}

export function createNodeTestFixture(): BenchmarkFixture {
  const rows = ['TAP version 13'];
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    const name = `retries a transient request with limit ${attempt}`;
    rows.push(`# Subtest: ${name}`, `ok ${attempt} - ${name}`, '  ---', '  duration_ms: 0.214', '  ...');
  }
  rows.push(
    '# Subtest: stops retrying after cancellation',
    'not ok 41 - stops retrying after cancellation',
    '  ---',
    '  duration_ms: 1.728',
    "  location: 'test/retry.test.js:72:1'",
    "  failureType: 'testCodeFailure'",
    "  error: 'expected no further attempts after cancellation'",
    "  code: 'ERR_ASSERTION'",
    '  expected: 0',
    '  actual: 1',
    "  operator: 'strictEqual'",
    '  stack: |-',
    '    TestContext.<anonymous> (test/retry.test.js:80:10)',
    '  ...',
    '1..41',
    '# tests 41',
    '# suites 0',
    '# pass 40',
    '# fail 1',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
    '# duration_ms 109.402',
  );

  return {
    name: 'node --test (TAP + 1 failure)',
    command: 'node --test',
    exitCode: 1,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      '[node-test]',
      'not ok 41 - stops retrying after cancellation',
      'expected no further attempts after cancellation',
      'ERR_ASSERTION',
      'expected: 0',
      'actual: 1',
      '# fail 1',
    ],
  };
}

export function createTscFixture(): BenchmarkFixture {
  const rows = [
    "src/config.ts(27,5): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/worker.ts(64,18): error TS2345: Argument of type 'Job | undefined' is not assignable to parameter of type 'Job'.",
    "  Type 'undefined' is not assignable to type 'Job'.",
  ];
  // This project enables listFiles in tsconfig.json.
  const libraries = ['es5', 'es2015.core', 'es2015.promise', 'es2015.collection', 'es2020.bigint', 'dom'];
  rows.push(...libraries.map((lib) => `/repo/node_modules/typescript/lib/lib.${lib}.d.ts`));
  const modules = ['auth', 'cache', 'config', 'http', 'queue', 'storage', 'worker'];
  const files = ['client', 'errors', 'index', 'options', 'types'];
  rows.push(...modules.flatMap((module) => files.map((file) => `/repo/src/${module}/${file}.ts`)));
  rows.push('/repo/src/config.ts', '/repo/src/worker.ts');

  return {
    name: 'tsc (listFiles output + 2 type errors)',
    command: 'tsc --noEmit',
    exitCode: 2,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      '[tsc]',
      "src/config.ts(27,5) TS2322: Type 'string' is not assignable to type 'number'.",
      "src/worker.ts(64,18) TS2345: Argument of type 'Job | undefined' is not assignable to parameter of type 'Job'.",
    ],
  };
}

export function createPytestFixture(): BenchmarkFixture {
  const rows = [
    '============================= test session starts ==============================',
    'platform linux -- Python 3.12.8, pytest-8.3.4, pluggy-1.5.0',
    'rootdir: /repo',
    'collected 41 items',
    '',
  ];
  for (let ttl = 1; ttl <= 40; ttl += 1) {
    const progress = `${Math.floor((ttl * 100) / 41)}`.padStart(3);
    rows.push(`tests/test_cache.py::test_keeps_fresh_entry[${ttl}] PASSED [${progress}%]`);
  }
  rows.push(
    'tests/test_cache.py::test_evicts_expired_entry FAILED                         [100%]',
    '',
    '=================================== FAILURES ===================================',
    '__________________________ test_evicts_expired_entry ___________________________',
    '>       assert cache.get("session") is None',
    "E       AssertionError: assert 'stale' is None",
    'tests/test_cache.py:48: AssertionError',
    '=========================== short test summary info ============================',
    "FAILED tests/test_cache.py::test_evicts_expired_entry - AssertionError: assert 'stale' is None",
    '========================= 1 failed, 40 passed in 0.23s =========================',
  );

  return {
    name: 'pytest (verbose passes + 1 failure)',
    command: 'pytest -v',
    exitCode: 1,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      '[pytest]',
      'tests/test_cache.py::test_evicts_expired_entry',
      "E AssertionError: assert 'stale' is None",
      '1 failed, 40 passed',
    ],
  };
}

export function createCargoTestFixture(): BenchmarkFixture {
  const rows = [
    '       Fresh serde v1.0.217',
    '       Fresh serde_json v1.0.138',
    '   Compiling relay-store v0.1.0 (/repo/relay-store)',
    '    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.72s',
    '     Running unittests src/lib.rs (target/debug/deps/relay_store-e68494a181a13d34)',
    '',
    'running 41 tests',
  ];
  const modules = ['cache', 'codec', 'config', 'store', 'worker'];
  const cases = ['defaults', 'empty_input', 'missing_key', 'round_trip', 'invalid_input', 'retry', 'timeout', 'overflow'];
  rows.push(...modules.flatMap((module) => cases.map((name) => `test ${module}::tests::${name} ... ok`)));
  rows.push(
    'test store::tests::rejects_stale_write ... FAILED',
    '',
    'failures:',
    '',
    '---- store::tests::rejects_stale_write stdout ----',
    "thread 'store::tests::rejects_stale_write' panicked at src/store.rs:118:9:",
    'assertion `left == right` failed',
    '  left: Ok(())',
    ' right: Err(StaleVersion)',
    'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace',
    '',
    'failures:',
    '    store::tests::rejects_stale_write',
    '',
    'test result: FAILED. 40 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
    'error: test failed, to rerun pass `--lib`',
  );

  return {
    name: 'cargo test (build progress + 1 failure)',
    command: 'cargo test',
    exitCode: 101,
    lines: toLines(rows.join('\n')),
    requiredSubstrings: [
      'test store::tests::rejects_stale_write ... FAILED',
      'src/store.rs:118:9',
      'Err(StaleVersion)',
      'test result: FAILED. 40 passed; 1 failed',
    ],
  };
}

export function getAllBenchmarkFixtures(): BenchmarkFixture[] {
  return [
    createDotnetBuildFixture(),
    createVitestFixture(),
    createGitDiffFixture(),
    createSearchFixture(),
    createGoTestFixture(),
    createNodeTestFixture(),
    createTscFixture(),
    createPytestFixture(),
    createCargoTestFixture(),
  ];
}

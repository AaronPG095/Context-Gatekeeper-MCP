import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { compressOutput } from '../src/compress/registry.js';
import { getAllBenchmarkFixtures } from './fixtures.js';
import { MIN_NAV_REDUCTION_PCT, runBudgetedNavBenchmark, runCollisionNavBenchmark, runNavBenchmark } from './nav-bench.js';
import { runStdioBenchmark } from './stdio-bench.js';
import { runCaptureBenchmark } from './capture-bench.js';

const MIN_REDUCTION_PCT = 60;

interface BenchRow {
  name: string;
  rawTokens: number;
  compressedTokens: number;
  reductionPct: number;
  diagnosticsOk: boolean;
}

async function main(): Promise<void> {
  const fixtures = getAllBenchmarkFixtures();
  const results: BenchRow[] = [];
  let allPassed = true;

  for (const fixture of fixtures) {
    const rawText = fixture.lines.map((l) => l.text).join('\n');
    const compressed = compressOutput(fixture.command, fixture.lines, fixture.exitCode);

    const rawTokens = encode(rawText).length;
    const compressedTokens = encode(compressed.summary).length;
    const reductionPct = ((rawTokens - compressedTokens) / rawTokens) * 100;

    const missing = fixture.requiredSubstrings.filter(
      (sub) => !compressed.summary.includes(sub),
    );
    const diagnosticsOk = missing.length === 0;

    if (reductionPct < MIN_REDUCTION_PCT || !diagnosticsOk) {
      allPassed = false;
      if (!diagnosticsOk) {
        console.error(
          `[FAIL] ${fixture.name}: missing diagnostics: ${missing.join(', ')}`,
        );
      }
      if (reductionPct < MIN_REDUCTION_PCT) {
        console.error(
          `[FAIL] ${fixture.name}: reduction ${reductionPct.toFixed(1)}% < ${MIN_REDUCTION_PCT}%`,
        );
      }
    }

    results.push({
      name: fixture.name,
      rawTokens,
      compressedTokens,
      reductionPct,
      diagnosticsOk,
    });
  }

  console.log('\n### Context-Gatekeeper-MCP Token Benchmark (gpt-tokenizer o200k_base)\n');
  console.log('| Scenario | Raw Tokens | Compressed Tokens | Reduction | Diagnostics |');
  console.log('| :--- | ---: | ---: | ---: | :---: |');
  for (const r of results) {
    console.log(
      `| ${r.name} | ${r.rawTokens} | ${r.compressedTokens} | ${r.reductionPct.toFixed(1)}% | ${r.diagnosticsOk ? 'PASS' : 'FAIL'} |`,
    );
  }

  const totalRaw = results.reduce((s, r) => s + r.rawTokens, 0);
  const totalComp = results.reduce((s, r) => s + r.compressedTokens, 0);
  const totalPct = ((totalRaw - totalComp) / totalRaw) * 100;
  console.log(
    `| **Total** | **${totalRaw}** | **${totalComp}** | **${totalPct.toFixed(1)}%** | ${allPassed ? '**PASS**' : '**FAIL**'} |\n`,
  );

  const nav = await runNavBenchmark();
  if (!nav.passed) {
    allPassed = false;
    console.error(
      `[FAIL] AST navigation: reduction ${nav.reductionPct.toFixed(1)}% < ${MIN_NAV_REDUCTION_PCT}%`,
    );
  }

  console.log('### AST Navigation Benchmark (gpt-tokenizer o200k_base)\n');
  console.log('| Scenario | Raw Full-File Tokens | AST Nav Tokens | Reduction | Status |');
  console.log('| :--- | ---: | ---: | ---: | :---: |');
  console.log(
    `| 6-file TS + C# repo_map -> symbol_outline -> read_symbol | ${nav.rawTokens} | ${nav.navTokens} | ${nav.reductionPct.toFixed(1)}% | ${nav.passed ? 'PASS' : 'FAIL'} |\n`,
  );

  const budgeted = await runBudgetedNavBenchmark();
  console.log(`Budgeted navigation vs. uncapped responses (including continuations) | ${budgeted.rawTokens} -> ${budgeted.navTokens} tokens | ${budgeted.reductionPct.toFixed(1)}% | ${budgeted.passed ? 'PASS' : 'FAIL'}\n`);
  allPassed &&= budgeted.passed;

  const collision = await runCollisionNavBenchmark();
  console.log(`TypeScript declaration references vs. name-only lookup | ${collision.rawTokens} -> ${collision.navTokens} tokens | ${collision.reductionPct.toFixed(1)}% | ${collision.recovered}/${collision.required} targets | ${collision.passed ? 'PASS' : 'FAIL'}\n`);
  allPassed &&= collision.passed;

  await runStdioBenchmark();

  const capture = await runCaptureBenchmark();
  console.log(`64 MiB mixed-stream capture peak Node RSS | ${(capture.bufferedKiB / 1024).toFixed(1)} -> ${(capture.boundedKiB / 1024).toFixed(1)} MiB | ${capture.reductionPct.toFixed(1)}% | ${capture.passed ? 'PASS' : 'FAIL'}`);
  allPassed &&= capture.passed;

  if (!allPassed) {
    process.exit(1);
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

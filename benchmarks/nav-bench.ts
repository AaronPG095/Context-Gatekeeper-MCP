import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from 'gpt-tokenizer/encoding/o200k_base';
import { indexWorkspace } from '../src/ast/indexer.js';
import { openDatabase } from '../src/store/db.js';
import { SymbolStore } from '../src/store/symbols.js';
import { findReferences } from '../src/tools/find-references.js';
import { readSymbol, readSymbols, type ReadSymbolsResult } from '../src/tools/read-symbol.js';
import { repoMap } from '../src/tools/repo-map.js';
import { symbolOutline } from '../src/tools/symbol-outline.js';

export const MIN_NAV_REDUCTION_PCT = 70;
export const MIN_BUDGETED_NAV_REDUCTION_PCT = 30;
const MIN_COLLISION_REDUCTION_PCT = 30;

export interface NavBenchResult {
  rawTokens: number;
  navTokens: number;
  reductionPct: number;
  passed: boolean;
}

function buildLongMethods(prefix: string, count: number): string[] {
  const lines: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    lines.push(
      `  processItem${i}(payload: string, flags: Record<string, boolean>): string {`,
      `    const normalized = payload.trim().toLowerCase();`,
      `    if (!normalized) return "${prefix}-empty-${i}";`,
      `    const suffix = flags.strict ? "strict" : "loose";`,
      `    return \`${prefix}-\${i}-\${normalized}-\${suffix}\`;`,
      `  }`,
    );
  }
  return lines;
}

function buildCSharpMethods(prefix: string, count: number): string[] {
  const lines: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    lines.push(
      `  public string EvaluateRule${i}(string input, bool strict) {`,
      `    if (string.IsNullOrWhiteSpace(input)) return "${prefix}_empty_${i}";`,
      `    var mode = strict ? "strict" : "relaxed";`,
      `    return $"{input.Trim()}:{mode}:${i}";`,
      `  }`,
    );
  }
  return lines;
}

/**
 * Benchmarks reading 6 full TS + C# files vs. navigating with
 * `repoMap` -> `symbolOutline` -> `readSymbol` using `o200k_base`.
 */
export async function runNavBenchmark(): Promise<NavBenchResult> {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-nav-bench-'));
  const db = openDatabase(':memory:');
  try {
    mkdirSync(join(dir, 'src', 'services'), { recursive: true });
    mkdirSync(join(dir, 'dotnet'), { recursive: true });

    const files: Record<string, string> = {
      'src/services/auth.ts': [
        'export interface SessionToken { userId: string; expiresAt: number; }',
        'export class AuthService {',
        ...buildLongMethods('auth', 14),
        '  validateSession(token: SessionToken): boolean {',
        '    return token.expiresAt > Date.now();',
        '  }',
        '}',
      ].join('\n'),
      'src/services/billing.ts': [
        'export class BillingService {',
        ...buildLongMethods('bill', 14),
        '}',
      ].join('\n'),
      'src/services/notify.ts': [
        'export class NotifyService {',
        ...buildLongMethods('notify', 14),
        '}',
      ].join('\n'),
      'src/services/storage.ts': [
        'export class StorageService {',
        ...buildLongMethods('store', 14),
        '}',
      ].join('\n'),
      'dotnet/OrderProcessor.cs': [
        'namespace Gatekeeper.Orders;',
        'public class OrderProcessor {',
        ...buildCSharpMethods('order', 14),
        '}',
      ].join('\n'),
      'dotnet/AuditLogger.cs': [
        'namespace Gatekeeper.Audit;',
        'public class AuditLogger {',
        ...buildCSharpMethods('audit', 14),
        '}',
      ].join('\n'),
    };

    for (const [rel, body] of Object.entries(files)) {
      writeFileSync(join(dir, rel), body);
    }

    const store = new SymbolStore(db);
    await indexWorkspace(store, dir);

    const rawAll = Object.keys(files)
      .map((rel) => `// ${rel}\n${readFileSync(join(dir, rel), 'utf8')}`)
      .join('\n\n');

    const mapRes = repoMap(store);
    const outlineRes = symbolOutline(store, { file: 'src/services/auth.ts' });
    const symRes = readSymbol(store, {
      rootDir: dir,
      file: 'src/services/auth.ts',
      symbol: 'AuthService.validateSession',
    });

    const navAll = [mapRes.content, outlineRes.content, symRes.content].join('\n\n');
    const rawTokens = encode(rawAll).length;
    const navTokens = encode(navAll).length;
    const reductionPct = ((rawTokens - navTokens) / rawTokens) * 100;

    return {
      rawTokens,
      navTokens,
      reductionPct,
      passed: reductionPct >= MIN_NAV_REDUCTION_PCT && symRes.content.includes('validateSession'),
    };
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compare budgeted navigation with the same requests before response capping. */
export async function runBudgetedNavBenchmark(): Promise<NavBenchResult> {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-budgeted-nav-bench-'));
  const db = openDatabase(':memory:');
  try {
    const file = 'a-target.ts';
    const symbols = ['prepareRecords', 'validateRecords'];
    const bodies = symbols.map((name, symbolIndex) => [
      `export function ${name}() {`,
      ...Array.from({ length: 135 }, (_, index) =>
        `  const record_${symbolIndex}_${index} = "deterministic evidence for repository record ${index}";`,
      ),
      '}',
    ]);
    writeFileSync(join(dir, file), bodies.flat().join('\n'));
    for (let i = 0; i < 180; i += 1) {
      const source = Array.from({ length: 8 }, (_, j) =>
        `export function collectModule${i}Record${j}ForValidation() {}`,
      );
      writeFileSync(join(dir, `module-${i}.ts`), source.join('\n'));
    }

    const store = new SymbolStore(db);
    await indexWorkspace(store, dir);
    const map = repoMap(store, { limit: 200 });
    const outline = symbolOutline(store, { file });
    const input = { rootDir: dir, file, symbols };
    const pages: ReadSymbolsResult[] = [];
    let cursor: string | undefined;
    do {
      const page = readSymbols(store, { ...input, cursor });
      pages.push(page);
      cursor = page.continuation;
    } while (cursor && pages.length < 20);

    // The pre-budget map listed every file and exported symbol in this fixture.
    const oldMap = store.getRepoMapEntries().map((entry) =>
      `${entry.rel_path} (${entry.line_count}L): ${entry.symbols.map((s) => `${s.kind} ${s.name}`).join(', ')}`,
    ).join('\n');
    let start = 1;
    const expectedBodies = bodies.map((lines) => {
      const numbered = lines.map((line) => `L${start++}: ${line}`);
      return numbered.join('\n');
    });
    start = 1;
    const oldRead = `${file}:\n` + bodies.map((lines, index) => {
      const range = `L${start}-L${start + lines.length - 1}`;
      start += lines.length;
      return `## ${symbols[index]} (${range})\n${expectedBodies[index]}`;
    }).join('\n---\n');

    const countTokens = (responses: string[]) =>
      responses.reduce((count, response) => count + encode(response).length, 0);
    const rawTokens = countTokens([oldMap, outline.content, oldRead]);
    const navTokens = countTokens([map.content, outline.content, ...pages.map((page) => page.text)]);
    const reductionPct = ((rawTokens - navTokens) / rawTokens) * 100;
    const evidenceRecovered = map.content.includes(file) && symbols.every((name, index) =>
      outline.content.includes(name) && pages.flatMap((page) => page.items)
        .filter((item) => item.symbol === name)
        .map((item) => item.content)
        .join('') === expectedBodies[index],
    );
    return {
      rawTokens,
      navTokens,
      reductionPct,
      passed: reductionPct >= MIN_BUDGETED_NAV_REDUCTION_PCT &&
        map.omitted_count > 0 && pages.length > 1 && !cursor && evidenceRecovered &&
        [map.content, ...pages.map((page) => page.text)].every((text) => text.length <= 12_000),
    };
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compare otherwise identical reference lookup and follow-up reads in colliding modules. */
export async function runCollisionNavBenchmark(): Promise<NavBenchResult & { recovered: number; required: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-collision-nav-bench-'));
  const db = openDatabase(':memory:');
  try {
    const symbol = 'renderSummary';
    const file = 'reports.ts';
    const requiredFiles = ['weekly.ts', 'monthly.ts', 'annual.ts'];
    writeFileSync(join(dir, file), `export function ${symbol}() { return "report"; }\n`);
    const writeCaller = (caller: string, module: string) => writeFileSync(join(dir, caller), [
      `import { ${symbol} } from "./${module}.js";`,
      `export function runReport() { return ${symbol}(); }`,
    ].join('\n'));
    for (const caller of requiredFiles) writeCaller(caller, 'reports');
    for (let i = 0; i < 64; i += 1) {
      writeFileSync(join(dir, `service-${i}.ts`), `export function ${symbol}() { return "service ${i}"; }`);
      writeCaller(`service-${i}-caller.ts`, `service-${i}`);
    }

    const store = new SymbolStore(db);
    await indexWorkspace(store, dir);
    const followUps = requiredFiles.flatMap((caller) => {
      const request = { file: caller, symbol: 'runReport', include_deps: true };
      return [
        JSON.stringify({ name: 'read_symbol', arguments: request }),
        readSymbols(store, { rootDir: dir, file: caller, symbols: ['runReport'], includeDeps: true }).text,
      ];
    });
    const unscoped = { symbol };
    const scoped = { symbol, file };
    const baseline = findReferences(store, unscoped);
    const resolved = findReferences(store, scoped);
    const countTokens = (input: typeof unscoped, output: string) => [
      JSON.stringify({ name: 'find_references', arguments: input }), output, ...followUps,
    ].reduce((total, message) => total + encode(message).length, 0);
    const rawTokens = countTokens(unscoped, baseline.content);
    const navTokens = countTokens(scoped, resolved.content);
    const required = requiredFiles.length;
    const recovered = requiredFiles.filter((caller) =>
      [baseline, resolved].every((response) =>
        response.content.split('\n').some((line) => line.startsWith(`${caller}:L2 |`))),
    ).length;
    const reductionPct = ((rawTokens - navTokens) / rawTokens) * 100;
    return {
      rawTokens, navTokens, reductionPct, recovered, required,
      passed: reductionPct >= MIN_COLLISION_REDUCTION_PCT && recovered === required && resolved.count === required,
    };
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

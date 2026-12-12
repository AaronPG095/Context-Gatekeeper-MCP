#!/usr/bin/env node
import './suppress-warnings.js';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

function parseGlobalFlags(argv: string[]): {
  rootDir: string;
  dbPath?: string;
  watch: boolean;
  daemon: boolean;
  rest: string[];
} {
  let rootDir = process.cwd();
  let dbPath: string | undefined;
  let watch = ['1', 'true'].includes(process.env.CONTEXTPLANE_WATCH ?? '');
  let daemon = ['1', 'true'].includes(process.env.CONTEXTPLANE_DAEMON ?? '');
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (rest.length === 0 && (arg === 'daemon' || arg === 'serve')) {
      rest.push(arg);
    } else if (arg === '--root' && argv[i + 1]) {
      rootDir = resolve(argv[++i]);
    } else if (arg === '--db' && argv[i + 1]) {
      dbPath = argv[++i];
    } else if (arg === '--watch') {
      watch = true;
    } else if (arg === '--daemon') {
      daemon = true;
    } else {
      rest.push(...argv.slice(i));
      break;
    }
  }
  return { rootDir, dbPath, watch, daemon, rest };
}

function printHelp(): void {
  console.error(`contextplane (alias: ctxplane) — Local-first MCP server & CLI proxy

Usage:
  contextplane [--root <dir>] [--db <path>] [--watch]  Start MCP stdio server
  contextplane serve --http [--port <p>] [--host <h>] [--token <t>]  Serve /mcp on 127.0.0.1:3000
  contextplane daemon [--root <dir>] [--db <path>] [--watch]  Start the shared query daemon
  contextplane --daemon [--root <dir>] [--db <path>]  Relay MCP stdio to the daemon
  contextplane proxy [--shrink-schemas] -- <cmd> [args...]  Wrap an upstream MCP stdio server
  contextplane run <command...>             Run command & print compact summary
  contextplane fetch <artifact_id> [--query <q>] [--range <a..b>] [--context <n>] [--max-lines <n>] [--cursor <cursor>]
  contextplane [--root <dir>] [--db <path>] impact <file> <symbol>
  contextplane [--root <dir>] [--db <path>] index [--scip <path>] [--lsp -- <command> [args...]]
  contextplane [--root <dir>] [--db <path>] edit-symbols <edits.json> [--verify <command>]
  contextplane stats [--all] [--days <n>] [--rule <name>] [--limit <n>] [--json] [--suggestions] [--prune]
  contextplane [--root <dir>] [--db <path>] ledger [--session <id>] [--all] [--json]
  contextplane [--root <dir>] [--db <path>] ledger --budget <tokens> [--session <id>] [--all] [--json]
  contextplane [--root <dir>] [--db <path>] ledger --budget <tokens> --serve <port>
  contextplane [--root <dir>] rule test <rule-or-file> [--input <sample-file>] [--command <command>]
  contextplane hook pre-tool-use            Selective PreToolUse stdin/stdout JSON hook
  contextplane hook test <command...>       Preview the PreToolUse hook decision
`);
}

async function runRuleTestCli(args: string[], rootDir: string): Promise<void> {
  const [target, ...options] = args;
  const usage = 'Usage: contextplane [--root <dir>] rule test <rule-or-file> [--input <sample-file>] [--command <command>]';
  if (!target || target.startsWith('--')) throw new Error(usage);
  let inputFile: string | undefined;
  let command: string | undefined;
  for (let i = 0; i < options.length; i += 2) {
    const [option, value] = [options[i], options[i + 1]];
    if (!value?.trim() || value.startsWith('--')) throw new Error(usage);
    if (option === '--input' && inputFile === undefined) inputFile = value;
    else if (option === '--command' && command === undefined) command = value;
    else throw new Error(usage);
  }
  const [{ compressWithRule, isBuiltinRule, isStandaloneHookCommand, selectRule },
    { matchesDeclarativeRule, readDeclarativeRules, readBoundedFile }, { stripAnsi }] =
    await Promise.all([
      import('./compress/registry.js'), import('./compress/declarative.js'), import('./compress/capture.js'),
    ]);

  const isFile = /[\\/]|\.json$/i.test(target);
  const rules = isBuiltinRule(target)
    ? [target]
    : isFile
      ? readDeclarativeRules(resolve(rootDir, target))
      : readDeclarativeRules(resolve(rootDir, '.contextplane/rules.json'))
        .filter((rule) => rule.name === target.replace(/^custom:/, ''));
  if (!rules.length) {
    if (!isFile) throw new Error(`No rules found for "${target}".`);
    console.log('Valid rule file: 0 rules');
    return;
  }

  const limit = 1024 * 1024;
  let sample = '';
  if (inputFile) {
    sample = readBoundedFile(resolve(rootDir, inputFile), limit);
  } else if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > limit) throw new Error(`Sample input exceeds ${limit} bytes.`);
      chunks.push(chunk);
    }
    sample = Buffer.concat(chunks).toString('utf8');
  }

  const text = stripAnsi(sample).replace(/\n$/, '');
  const lines = text ? text.split('\n').map((line) => ({ stream: 'stdout' as const, text: line })) : [];
  for (const rule of rules) {
    const label = typeof rule === 'string' ? rule : `custom:${rule.name}`;
    console.log(`Valid rule: ${label}`);
    if (typeof rule !== 'string' && command !== undefined) {
      if (!isStandaloneHookCommand(command) || !matchesDeclarativeRule(rule, command)) {
        console.log('Command did not match this rule.');
        continue;
      }
      console.log('Command matched this rule.');
    }
    if (sample || inputFile) {
      const sampleCommand = command ?? label;
      const { rule: applied, summary } = compressWithRule(rule, sampleCommand, lines, 0, selectRule(sampleCommand));
      console.log(`Applied rule: ${applied}\n${summary}`);
    }
  }
}

async function runImpactCli(args: string[], rootDir: string, dbPath?: string): Promise<void> {
  const [file, symbol] = args;
  if (args.length !== 2 || !file.trim() || !symbol.trim()) {
    throw new Error('Usage: contextplane [--root <dir>] [--db <path>] impact <file> <symbol>');
  }
  const [{ indexWorkspace }, { getDefaultDbPath, openDatabase }, { SymbolStore }] = await Promise.all([
    import('./ast/indexer.js'), import('./store/db.js'), import('./store/symbols.js'),
  ]);
  const db = openDatabase(dbPath ?? getDefaultDbPath(rootDir));
  try {
    const store = new SymbolStore(db);
    await indexWorkspace(store, rootDir);
    const impact = store.getImpact(file, symbol, rootDir);
    if (!impact) throw new Error(`Symbol "${symbol}" was not found or is ambiguous in "${file}".`);
    console.log(JSON.stringify(impact, null, 2));
  } finally {
    db.close();
  }
}

async function runEditSymbolsCli(args: string[], rootDir: string, dbPath?: string): Promise<void> {
  const usage = 'Usage: contextplane [--root <dir>] [--db <path>] edit-symbols <edits.json> [--verify <command>]';
  const inputPath = args[0];
  if (!inputPath || inputPath.startsWith('--')) throw new Error(usage);
  let verifyCommand: string | undefined;
  for (let i = 1; i < args.length; i += 1) {
    if (args[i] === '--verify' && verifyCommand === undefined && args[i + 1]?.trim()) {
      verifyCommand = args[++i];
    } else {
      throw new Error(usage);
    }
  }
  const parsed = JSON.parse((await import('node:fs')).readFileSync(resolve(rootDir, inputPath), 'utf8')) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((item) =>
    typeof item !== 'object' || item === null ||
    typeof (item as Record<string, unknown>).file !== 'string' ||
    typeof (item as Record<string, unknown>).symbol !== 'string' ||
    typeof (item as Record<string, unknown>).expected_hash !== 'string' ||
    typeof (item as Record<string, unknown>).replacement !== 'string'
  )) throw new Error('edits.json must be a non-empty array of { file, symbol, expected_hash, replacement }.');

  const [{ indexWorkspace }, { getDefaultDbPath, openDatabase }, { SymbolStore }, { editSymbols }, { runVerifier }] =
    await Promise.all([
      import('./ast/indexer.js'), import('./store/db.js'), import('./store/symbols.js'),
      import('./tools/edit-symbol.js'), import('./tools/verify-command.js'),
    ]);
  const db = openDatabase(dbPath ?? getDefaultDbPath(rootDir));
  try {
    const store = new SymbolStore(db);
    await indexWorkspace(store, rootDir);
    await editSymbols(store, parsed.map((item) => {
      const { file, symbol, expected_hash, replacement } = item as Record<string, string>;
      return { rootDir, file, symbol, expectedHash: expected_hash, replacement };
    }), verifyCommand === undefined ? undefined : () => runVerifier(verifyCommand, rootDir));
    console.log(`Edited ${parsed.length} symbol${parsed.length === 1 ? '' : 's'}${verifyCommand ? ' and verified' : ''}.`);
  } finally {
    db.close();
  }
}

async function runIndexCli(args: string[], rootDir: string, dbPath?: string): Promise<void> {
  const usage = 'Usage: contextplane index [--scip <path>] [--lsp -- <command> [args...]]';
  let scipPath: string | undefined;
  let lsp: string[] | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--scip' && scipPath === undefined && args[i + 1]?.trim() && !args[i + 1].startsWith('--')) {
      scipPath = args[++i];
    } else if (args[i] === '--lsp' && args[i + 1] === '--' && args[i + 2]?.trim()) {
      lsp = args.slice(i + 2);
      break;
    } else {
      throw new Error(usage);
    }
  }
  const [{ indexWorkspace }, { getDefaultDbPath, openDatabase }, { SymbolStore }] = await Promise.all([
    import('./ast/indexer.js'), import('./store/db.js'), import('./store/symbols.js'),
  ]);
  const scip = scipPath === undefined ? undefined
    : (await import('./ast/scip-import.js')).readScipIndex(rootDir, resolve(scipPath));
  const db = openDatabase(dbPath ?? getDefaultDbPath(rootDir));
  try {
    const store = new SymbolStore(db);
    const stats = await indexWorkspace(store, rootDir, undefined, scip);
    const enrichment = lsp ? await (await import('./ast/lsp-enrichment.js')).enrichWithLsp(store, rootDir, lsp) : undefined;
    console.log(JSON.stringify({ ...stats, scipDocuments: scip?.length, lsp: enrichment }));
  } finally {
    db.close();
  }
}

async function runStatsCli(
  args: string[],
  rootDir: string,
  dbPath?: string,
): Promise<void> {
  const [
    { telemetryDbPaths },
    { aggregateStats, formatStatsReport, formatStatsSuggestions, pruneStaleCacheDbs },
  ] = await Promise.all([import('./store/telemetry-query.js'), import('./store/telemetry.js')]);

  let all = false;
  let json = false;
  let prune = false;
  let suggestions = false;
  let days: number | undefined;
  let rule: string | undefined;
  let limit: number | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--all') all = true;
    else if (arg === '--json') json = true;
    else if (arg === '--prune') prune = true;
    else if (arg === '--suggestions') suggestions = true;
    else if (arg === '--rule' && args[i + 1] && !args[i + 1].startsWith('-')) {
      rule = args[++i];
    } else if (arg === '--limit' && /^\d+$/.test(args[i + 1] ?? '')) {
      const parsed = Number(args[++i]);
      if (Number.isSafeInteger(parsed)) limit = parsed;
    } else if (arg === '--days' && args[i + 1]) {
      const parsed = Number(args[++i]);
      if (Number.isFinite(parsed) && parsed > 0) days = parsed;
    }
  }

  if (prune) {
    const res = pruneStaleCacheDbs();
    console.log(
      json
        ? JSON.stringify(res, null, 2)
        : `Pruned ${res.removed} stale cache DB(s) (${res.kept} kept).`,
    );
    return;
  }

  const sinceMs = days ? Date.now() - days * 86_400_000 : undefined;
  const targets = telemetryDbPaths(rootDir, dbPath, all || (suggestions && !dbPath) ? 'cache' : 'workspace');
  const summary = aggregateStats(targets, { sinceMs, suggestions, rule, limit });

  if (summary.suggestions) {
    console.log(json ? JSON.stringify(summary.suggestions, null, 2) : formatStatsSuggestions(summary.suggestions));
  } else if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatStatsReport(summary));
  }
}

async function runLedgerCli(args: string[], rootDir: string, dbPath?: string): Promise<void> {
  let sessionId: string | undefined;
  let all = false;
  let json = false;
  let budget: number | undefined;
  let servePort: number | undefined;
  const usage = 'Usage: contextplane [--root <dir>] [--db <path>] ledger [--session <id>] [--all] [--json] [--budget <tokens> [--serve <port>]]';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') json = true;
    else if (arg === '--all') all = true;
    else if (arg === '--session' && sessionId === undefined && args[i + 1]?.trim() && !args[i + 1].startsWith('--')) {
      sessionId = args[++i].trim();
    } else if (arg === '--budget' && budget === undefined && /^\d+$/.test(args[i + 1] ?? '')) {
      const parsed = Number(args[++i]);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error('--budget must be a positive safe integer.');
      budget = parsed;
    } else if (arg === '--serve' && servePort === undefined && /^\d+$/.test(args[i + 1] ?? '')) {
      const parsed = Number(args[++i]);
      if (!Number.isSafeInteger(parsed) || parsed > 65535) throw new Error('--serve port must be between 0 and 65535.');
      servePort = parsed;
    } else {
      throw new Error(usage);
    }
  }
  if (servePort !== undefined && budget === undefined) throw new Error('--serve requires --budget.');
  if (servePort !== undefined && json) throw new Error('--json cannot be combined with --serve.');
  if (budget !== undefined) {
    const options = {
      rootDir,
      dbPath,
      all,
      sessionId: sessionId ?? (process.env.CONTEXTPLANE_SESSION_ID?.trim() || undefined),
      budget,
    };
    const { createBudgetReader } = await import('./store/budget.js');
    if (servePort !== undefined) {
      const { startLedgerFeed } = await import('./ledger-feed.js');
      const instance = await startLedgerFeed({ ...options, port: servePort });
      const shutdown = () => {
        void instance.close().catch((error: unknown) => {
          console.error(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        });
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
      console.error(`ContextPlane ledger feed listening on ${instance.url}`);
      return;
    }
    const snapshot = createBudgetReader(options)();
    console.log(json ? JSON.stringify(snapshot, null, 2) : [
      `Session ${snapshot.sessionId ?? '—'}: ${snapshot.estimatedReturnedTokens} / ${snapshot.limit} estimated returned tokens`,
      `Remaining: ${snapshot.remaining}; status: ${snapshot.advisoryAction}`,
      `Prompt input fingerprint: ${snapshot.promptCacheFingerprint} (${snapshot.promptCacheStable ? 'stable' : 'changed'})`,
    ].join('\n'));
    return;
  }
  const [{ telemetryDbPaths }, { formatSessionLedger, readSessionLedger }] =
    await Promise.all([import('./store/telemetry-query.js'), import('./store/ledger.js')]);
  const paths = telemetryDbPaths(rootDir, dbPath, all ? 'both' : 'workspace');
  const ledger = readSessionLedger(paths, sessionId ?? (process.env.CONTEXTPLANE_SESSION_ID?.trim() || undefined));
  console.log(json ? JSON.stringify(ledger, null, 2) : formatSessionLedger(ledger));
}

function quoteRunArg(arg: string): string {
  const isWindows = process.platform === 'win32';
  const plainArg = isWindows ? /^[\w./\\:@+=,-]+$/ : /^[\w./:@+=,-]+$/;
  if (plainArg.test(arg)) return arg;
  return isWindows
    ? `'${arg.replace(/'/g, "''")}'`
    : `'${arg.replace(/'/g, "'\"'\"'")}'`;
}

async function runCliProxy(
  subcommand: string,
  args: string[],
  rootDir: string,
  dbPath?: string,
): Promise<void> {
  const [
    { ArtifactStore },
    { getDefaultDbPath, openDatabase },
    { TelemetryStore },
    { newSessionId },
    { measuredFetchChunk, measuredRunCompact },
  ] = await Promise.all([
    import('./store/artifacts.js'),
    import('./store/db.js'),
    import('./store/telemetry.js'),
    import('./store/ledger.js'),
    import('./tools/measured-artifacts.js'),
  ]);

  const resolvedDb = dbPath ?? getDefaultDbPath(rootDir);
  const db = openDatabase(resolvedDb);
  const store = new ArtifactStore(db);
  const telemetry = new TelemetryStore(db);
  const measurement = { artifactStore: store, telemetryStore: telemetry, sessionId: newSessionId() };
  try {
    telemetry.setMeta('root_dir', rootDir);
  } catch {
    // Ignore metadata write failure.
  }

  try {
    if (subcommand === 'run') {
      const command = args.length > 1
        ? args.map(quoteRunArg).join(' ')
        : args[0] ?? '';
      if (!command.trim()) {
        printHelp();
        process.exitCode = 1;
        return;
      }
      const { result, text } = await measuredRunCompact(measurement, {
        command,
        cwd: rootDir,
        // Windows PowerShell's native argument binder can drop empty arguments and quotes.
        argv: process.platform === 'win32' && args.length > 1 ? args : undefined,
      }, 'cli');
      process.stdout.write(text);
      process.exitCode = result.exit_code;
      return;
    }

    if (subcommand === 'fetch') {
      const artifactId = args[0];
      if (!artifactId) {
        printHelp();
        process.exitCode = 1;
        return;
      }
      let query: string | undefined;
      let lineRange: string | undefined;
      let contextLines: number | undefined;
      let maxLines: number | undefined;
      let cursor: string | undefined;

      for (let i = 1; i < args.length; i += 1) {
        if (args[i] === '--query' && args[i + 1]) query = args[++i];
        else if (args[i] === '--cursor' && args[i + 1]) cursor = args[++i];
        else if (args[i] === '--range' && args[i + 1]) lineRange = args[++i];
        else if (args[i] === '--context' && args[i + 1]) {
          const parsed = Number(args[++i]);
          if (Number.isFinite(parsed) && parsed >= 0) contextLines = parsed;
        } else if (args[i] === '--max-lines' && args[i + 1]) {
          const parsed = Number(args[++i]);
          if (Number.isFinite(parsed) && parsed > 0) maxLines = parsed;
        }
      }

      const text = measuredFetchChunk(measurement, {
        artifact_id: artifactId,
        query,
        line_range: lineRange,
        context_lines: contextLines,
        max_lines: maxLines,
        cursor,
      }, 'cli');
      process.stdout.write(text);
      return;
    }

    printHelp();
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const { rootDir, dbPath, watch, daemon, rest } = parseGlobalFlags(process.argv.slice(2));
  const sub = rest[0];

  if (sub === '--help' || sub === '-h') {
    printHelp();
    return;
  }

  if (sub === 'stats') {
    await runStatsCli(rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'ledger') {
    await runLedgerCli(rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'impact') {
    await runImpactCli(rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'edit-symbols') {
    await runEditSymbolsCli(rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'index') {
    await runIndexCli(rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'rule' && rest[1] === 'test') {
    await runRuleTestCli(rest.slice(2), rootDir);
    return;
  }

  if (sub === 'hook' && rest[1] === 'pre-tool-use') {
    const { runPreToolUseHookCli } = await import('./hook.js');
    await runPreToolUseHookCli();
    return;
  }

  if (sub === 'hook' && rest[1] === 'test' && rest.slice(2).some((arg) => arg.trim())) {
    const { runHookTestCli } = await import('./hook.js');
    const args = rest.slice(2);
    runHookTestCli(args.length === 1 ? args[0] : args.map(quoteRunArg).join(' '));
    return;
  }

  if (sub === 'run' || sub === 'fetch') {
    await runCliProxy(sub, rest.slice(1), rootDir, dbPath);
    return;
  }

  if (sub === 'proxy') {
    const shrinkSchemas = rest[1] === '--shrink-schemas';
    const separator = shrinkSchemas ? 2 : 1;
    const [, command, ...args] = rest.slice(separator);
    if (rest[separator] !== '--' || !command?.trim()) {
      throw new Error('Usage: contextplane proxy [--shrink-schemas] -- <cmd> [args...]');
    }
    const { runMcpProxy } = await import('./proxy/mcp-proxy.js');
    await runMcpProxy({ command, args, shrinkSchemas, rootDir, dbPath });
    return;
  }

  if (sub === 'serve' && rest[1] === '--http') {
    const { parseArgs } = await import('node:util');
    const { values } = parseArgs({
      args: rest.slice(2),
      options: { host: { type: 'string' }, port: { type: 'string' }, token: { type: 'string' } },
    });
    if (values.port !== undefined && (!/^\d+$/.test(values.port) || Number(values.port) > 65535)) {
      throw new Error('Expected --port between 0 and 65535');
    }
    if (values.host !== undefined && !values.host.trim()) throw new Error('Empty --host');
    const { startHttpServer } = await import('./http/server.js');
    const instance = await startHttpServer({
      rootDir, dbPath, watch, ...values, port: values.port === undefined ? undefined : Number(values.port),
    });
    const shutdown = () => {
      void instance.close().catch((error: unknown) => {
        console.error(String(error));
        process.exitCode = 1;
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    console.error(`ContextPlane HTTP listening on ${instance.url}`);
    return;
  }

  if (sub === 'daemon' && rest.length === 1) {
    const { startDaemon } = await import('./daemon/ipc.js');
    const instance = await startDaemon({ rootDir, dbPath, watch });
    const shutdown = () => {
      void instance.close().catch((error: unknown) => {
        console.error(String(error));
        process.exitCode = 1;
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    console.error(`ContextPlane daemon listening on ${instance.address}`);
    return;
  }

  if (sub !== undefined && sub !== 'serve') {
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (daemon) {
    const { connectDaemon } = await import('./daemon/ipc.js');
    const socket = await connectDaemon({ rootDir, dbPath });
    try {
      const closed = once(socket, 'close');
      process.stdin.pipe(socket);
      socket.pipe(process.stdout, { end: false });
      await closed;
    } finally {
      process.stdin.unpipe(socket);
      process.stdin.pause();
      socket.destroy();
    }
    return;
  }

  const { createGatekeeperServer } = await import('./server.js');
  const instance = createGatekeeperServer({ rootDir, dbPath, watch });
  const transport = new StdioServerTransport();
  let closed = false;
  const shutdown = () => {
    if (closed) return;
    closed = true;
    void instance.close().catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.once('end', shutdown);
  await instance.server.connect(transport);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

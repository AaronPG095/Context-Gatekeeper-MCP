#!/usr/bin/env node
import './suppress-warnings.js';
import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

function parseGlobalFlags(argv: string[]): {
  rootDir: string;
  dbPath?: string;
  rest: string[];
} {
  let rootDir = process.cwd();
  let dbPath: string | undefined;
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) {
      rootDir = resolve(argv[++i]);
    } else if (arg === '--db' && argv[i + 1]) {
      dbPath = argv[++i];
    } else {
      rest.push(...argv.slice(i));
      break;
    }
  }
  return { rootDir, dbPath, rest };
}

function printHelp(): void {
  console.error(`context-gatekeeper-mcp — Local-first MCP server & CLI proxy

Usage:
  context-gatekeeper-mcp [--root <dir>] [--db <path>]         Start MCP stdio server
  context-gatekeeper-mcp run <command...>                     Run command & print compact summary
  context-gatekeeper-mcp fetch <artifact_id> [--query <q>] [--range <a..b>] [--context <n>] [--max-lines <n>] [--cursor <cursor>]
  context-gatekeeper-mcp stats [--all] [--days <n>] [--rule <name>] [--limit <n>] [--json] [--suggestions] [--prune]
  context-gatekeeper-mcp hook pre-tool-use                    Selective PreToolUse stdin/stdout JSON hook
  context-gatekeeper-mcp hook test <command...>              Preview the PreToolUse hook decision
`);
}

async function runStatsCli(
  args: string[],
  rootDir: string,
  dbPath?: string,
): Promise<void> {
  const [
    { getDefaultDbPath },
    { aggregateStats, formatStatsReport, formatStatsSuggestions, listCacheDbPaths, pruneStaleCacheDbs },
  ] = await Promise.all([import('./store/db.js'), import('./store/telemetry.js')]);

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
  const targets = all || (suggestions && !dbPath) ? listCacheDbPaths() : [dbPath ?? getDefaultDbPath(rootDir)];
  const summary = aggregateStats(targets, { sinceMs, suggestions, rule, limit });

  if (summary.suggestions) {
    console.log(json ? JSON.stringify(summary.suggestions, null, 2) : formatStatsSuggestions(summary.suggestions));
  } else if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatStatsReport(summary));
  }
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
    { fetchChunk },
    { runCompact },
  ] = await Promise.all([
    import('./store/artifacts.js'),
    import('./store/db.js'),
    import('./store/telemetry.js'),
    import('./tools/fetch-chunk.js'),
    import('./tools/run-compact.js'),
  ]);

  const resolvedDb = dbPath ?? getDefaultDbPath(rootDir);
  const db = openDatabase(resolvedDb);
  const store = new ArtifactStore(db);
  const telemetry = new TelemetryStore(db);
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
      const started = Date.now();
      const res = await runCompact(store, {
        command,
        cwd: rootDir,
        // Windows PowerShell's native argument binder can drop empty arguments and quotes.
        argv: process.platform === 'win32' && args.length > 1 ? args : undefined,
      });
      const header = `artifact_id=${res.artifact_id} exit=${res.exit_code} rule=${res.rule}`;
      const text = `${header}\n${res.summary}\n`;
      process.stdout.write(text);
      try {
        telemetry.recordEvent({
          tool: 'run_compact',
          target: res.rule,
          artifactId: res.artifact_id,
          baselineChars: store.getArtifact(res.artifact_id)?.raw_chars ?? 0,
          returnedChars: text.length,
          durationMs: Date.now() - started,
        });
      } catch {
        // Telemetry must never break CLI proxy.
      }
      process.exitCode = res.exit_code;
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

      const started = Date.now();
      const res = fetchChunk(store, {
        artifact_id: artifactId,
        query,
        line_range: lineRange,
        context_lines: contextLines,
        max_lines: maxLines,
        cursor,
      });
      const text = `${res.content}\n`;
      process.stdout.write(text);
      try {
        telemetry.recordEvent({
          tool: 'fetch_chunk',
          target: res.mode,
          artifactId,
          baselineChars: 0,
          returnedChars: text.length,
          durationMs: Date.now() - started,
        });
      } catch {
        // Telemetry must never break CLI proxy.
      }
      return;
    }

    printHelp();
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const { rootDir, dbPath, rest } = parseGlobalFlags(process.argv.slice(2));
  const sub = rest[0];

  if (sub === '--help' || sub === '-h') {
    printHelp();
    return;
  }

  if (sub === 'stats') {
    await runStatsCli(rest.slice(1), rootDir, dbPath);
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

  if (sub !== undefined && sub !== 'serve') {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const { createGatekeeperServer } = await import('./server.js');
  const instance = createGatekeeperServer({ rootDir, dbPath });
  const transport = new StdioServerTransport();
  const shutdown = () => {
    instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await instance.server.connect(transport);
}

void main();

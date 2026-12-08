import type { OutputLine } from '../store/artifacts.js';
import { loadDeclarativeRules, matchesDeclarativeRule, compressDeclarativeText, type DeclarativeRule } from './declarative.js';
import { compressCargo } from './rules/cargo.js';
import { compressDotnet } from './rules/dotnet.js';
import { compressEslint } from './rules/eslint.js';
import { compressGeneric } from './rules/generic.js';
import { compressGit } from './rules/git.js';
import { compressGo } from './rules/go.js';
import { compressJson } from './rules/json.js';
import { compressNodeTest } from './rules/node-test.js';
import { compressPytest } from './rules/pytest.js';
import { compressSearch } from './rules/search.js';
import { compressTsc } from './rules/tsc.js';
import { compressVitest } from './rules/vitest.js';

type BuiltinCompressor = (lines: OutputLine[], exitCode: number, command: string, maxChars?: number) => string | undefined;

const BUILTIN_COMPRESSORS = {
  dotnet: compressDotnet,
  vitest: compressVitest,
  'node-test': compressNodeTest,
  go: compressGo,
  cargo: compressCargo,
  git: (lines, exitCode, command) => compressGit(command, lines, exitCode),
  tsc: compressTsc,
  eslint: compressEslint,
  pytest: compressPytest,
  search: (lines, exitCode, _command, maxChars) => compressSearch(lines, exitCode, maxChars),
  json: compressJson,
  generic: compressGeneric,
} satisfies Record<string, BuiltinCompressor>;

type BuiltinRuleName = keyof typeof BUILTIN_COMPRESSORS;
type CommandRuleName = Exclude<BuiltinRuleName, 'json'>;
export type CompressorRuleName = BuiltinRuleName | `custom:${string}`;

export function isBuiltinRule(name: string): name is BuiltinRuleName {
  return Object.hasOwn(BUILTIN_COMPRESSORS, name);
}

export interface CompressedOutput {
  rule: CompressorRuleName;
  summary: string;
}

const SHELL_GLUE_RE =
  /^(?:cd|set-location|push-location|pop-location|pushd|popd|true|exit(?:\s+\$?\w+)?|stop-process|start-sleep)\b/i;
const ENV_ASSIGN_RE = /^(?:\$env:\w+\s*=|(?:set|export)\s+\w+=)/i;
const SHELL_SYNTAX_RE = /[;|><`&\r\n]|\$\(/;

const WRAPPED_COMMAND_RE =
  /^(?:(?:\S*[/\\])?(?:npx|npm|pnpm|yarn|bunx)(?:\.(?:cmd|exe|ps1))?\s+(?:\S+\s+)*)?(?:"[^"]*[/\\]|'[^']*[/\\]|["']?(?:[^\s"']*[/\\])?)(?:contextplane|ctxplane|context-gatekeeper-mcp)(?:\.(?:cmd|exe|ps1)|@[^\s"']+)?["']?(?=\s|$)/i;
const WRAPPED_NODE_CLI_RE =
  /^(?:\S*[/\\])?node(?:\.exe)?(?:\s+--[\w=-]+)*\s+["']?(?:[^"']*?[/\\])?dist[/\\]src[/\\]cli\.js["']?\s+run(?=\s|$)/i;

type HookRule = 'dotnet' | 'vitest' | 'tsc' | 'pytest' | 'go' | 'node-test' | 'cargo' | 'search';

const HOOK_COMMANDS: ReadonlyArray<readonly [HookRule, RegExp]> = [
  ['dotnet', /^dotnet\s+(?:build|test|restore|publish)(?=\s|$)/i],
  ['vitest', /^(?:(?:npx|pnpm\s+exec|npm\s+exec)(?:\s+(?:--no-install|-y))?\s+)?vitest(?=\s|$)/i],
  ['tsc', /^(?:(?:npx|pnpm\s+exec|npm\s+exec)(?:\s+(?:--no-install|-y))?\s+)?tsc(?=\s|$)/i],
  ['node-test', /^(?:\S*[/\\])?node(?:\.exe)?(?:\s+--[\w=-]+)*\s+--test(?=\s|$)/i],
  ['vitest', /^node(?:\s+--[\w=-]+)*\s+\S*vitest[/\\]+vitest\.mjs(?=\s|$)/i],
  ['tsc', /^node(?:\s+--[\w=-]+)*\s+\S*typescript[/\\]+bin[/\\]+tsc(?=\s|$)/i],
  ['pytest', /^pytest(?=\s|$)/i],
  ['go', /^(?:\S*[/\\])?go(?:\.exe)?\s+(?:test|build|vet)(?=\s|$)/i],
  ['cargo', /^(?:\S*[/\\])?cargo(?:\.exe)?(?:\s+\+\S+)?\s+(?:test|build|check|clippy)(?=\s|$)/i],
  ['search', /^(?:\S*[/\\])?(?:rg(?:\.exe)?|git(?:\.exe)?\s+grep)(?=\s|$)/i],
];

function matchHookRule(command: string): HookRule | undefined {
  return HOOK_COMMANDS.find(([, pattern]) => pattern.test(command))?.[0];
}

/** Automatic rewrites require a standalone command that has not been wrapped. */
export function isStandaloneHookCommand(command: string): boolean {
  const trimmed = command.trim();
  return trimmed.length > 0
    && !SHELL_SYNTAX_RE.test(command)
    && !/[()]/.test(stripQuotedArgs(trimmed))
    && !WRAPPED_COMMAND_RE.test(trimmed)
    && !WRAPPED_NODE_CLI_RE.test(trimmed);
}

export function selectHookRule(command: string): HookRule | undefined {
  return isStandaloneHookCommand(command) ? matchHookRule(command.trim()) : undefined;
}

function unwrapShellInvocation(command: string): string {
  const shellPrefix = /^\s*(?:powershell(?:\.exe)?\s+(?:[^\s"';&|]+\s+)*?-(?:command|c)|cmd(?:\.exe)?\s+\/c)\s+/i;
  const prefix = shellPrefix.exec(command);
  if (!prefix) return command;

  const payload = command.slice(prefix[0].length);
  const quoted = /^(?:"((?:[^"\\`]|[\\`][\s\S])*)"|'([^']*)')\s*$/.exec(payload);
  return quoted?.[1] ?? quoted?.[2] ?? command;
}

function splitShellSegments(command: string): string[] {
  const rawSegments: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < command.length) {
        buf += ch + command[++i];
        continue;
      }
      if (ch === '`' && quote === '"' && i + 1 < command.length) {
        buf += ch + command[++i];
        continue;
      }
      if (ch === quote) quote = null;
      buf += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }

    if (ch === ';') {
      rawSegments.push(buf);
      buf = '';
      continue;
    }

    if ((ch === '&' || ch === '|') && command[i + 1] === ch) {
      rawSegments.push(buf);
      buf = '';
      i += 1;
      continue;
    }

    buf += ch;
  }
  rawSegments.push(buf);

  const cleaned: string[] = [];
  for (const raw of rawSegments) {
    let seg = raw.trim();
    // Unwrap PowerShell `if ($LASTEXITCODE ...) { ... }` wrappers around chained steps.
    seg = seg.replace(/^if\s*\([^)]*\)\s*\{\s*/i, '').replace(/\s*\}+\s*$/, '').trim();
    if (!seg || SHELL_GLUE_RE.test(seg) || ENV_ASSIGN_RE.test(seg)) continue;
    cleaned.push(seg);
  }
  return cleaned;
}

function stripQuotedArgs(segment: string): string {
  return segment.replace(/"(?:\\.|`.|[^"])*"|'[^']*'/g, '""');
}

const GIT_PREFIX_RE =
  /^(?:\S*[/\\])?git(?:\.exe)?(?:\s+(?:--no-pager|-c\s+\S+|--git-dir(?:=\S+|\s+\S+)|--work-tree(?:=\S+|\s+\S+)))*\s+(diff|status|log|grep)\b/;

function matchSegmentRule(segment: string): Exclude<CommandRuleName, 'generic'> | null {
  const lower = stripQuotedArgs(segment).trim().toLowerCase();
  if (SHELL_SYNTAX_RE.test(lower)) return null;
  const explicitCommand = lower
    .replace(/^(?:\S*[/\\])?(dotnet|node|vitest|tsc|pytest)(?:\.exe|\.cmd)?(?=\s|$)/, '$1')
    .replace(/^(?:npm|pnpm)(?:\.cmd)?\s+exec\s+--\s+(?=(?:vitest|tsc)(?:\s|$))/, '')
    .replace(/^python(?:3|\.exe)?\s+-m\s+(?=pytest(?:\s|$))/, '');
  const hookRule = matchHookRule(explicitCommand);
  if (hookRule) return hookRule;
  const gitSubcommand = GIT_PREFIX_RE.exec(lower)?.[1];
  if (/^(?:\S*[/\\])?(?:rg(?:\.exe)?|select-string)(?=\s|$)/.test(lower) || gitSubcommand === 'grep') {
    return 'search';
  }
  if (/^(?:npm|pnpm)(?:\.cmd)?\s+(?:test|run\s+test)(?=\s|$)/.test(lower)) {
    return 'vitest';
  }
  if (/\bnode(?:\.exe)?\b[^\n]*\s--test\b/.test(lower)) {
    return 'node-test';
  }
  if (/\bgo(?:\.exe)?\s+(?:test|vet|build)\b/.test(lower)) {
    return 'go';
  }
  if (gitSubcommand) {
    return 'git';
  }
  if (/^(?:npm|pnpm)(?:\.cmd)?\s+run\s+typecheck(?=\s|$)/.test(lower)) {
    return 'tsc';
  }
  if (/\b(?:eslint|biome|(?:npm|pnpm)(?:\.cmd)?\s+run\s+lint)\b/.test(lower)) {
    return 'eslint';
  }
  return null;
}

/**
 * Classifies a command string into a specialized compressor rule, falling back
 * to `generic` when no specialized rule matches or when a shell chain mixes
 * incompatible commands (so narrow rules never swallow output from chained tools).
 */
export function selectRule(command: string): CommandRuleName {
  const segments = splitShellSegments(unwrapShellInvocation(command));
  if (segments.length === 0) return 'generic';

  const rules = segments.map(matchSegmentRule);
  const first = rules[0];
  if (!first) return 'generic';

  for (let i = 1; i < rules.length; i += 1) {
    if (rules[i] !== first) {
      return 'generic';
    }
  }
  return first;
}

/**
 * Compresses raw command lines using the best-matching rule for `command`.
 */
export function compressOutput(
  command: string,
  lines: OutputLine[],
  exitCode: number,
  cwd?: string,
): CompressedOutput {
  const custom = cwd && isStandaloneHookCommand(command)
    ? loadDeclarativeRules(cwd).find((rule) => matchesDeclarativeRule(rule, command))
    : undefined;
  const selected = selectRule(command);
  return compressWithRule(custom || (selected === 'generic' ? 'json' : selected), command, lines, exitCode, selected);
}

/** Applies an explicitly selected rule, including the same fallback used in normal runs. */
export function compressWithRule(
  rule: BuiltinRuleName | DeclarativeRule,
  command: string,
  lines: OutputLine[],
  exitCode: number,
  fallback: CommandRuleName = 'generic',
): CompressedOutput {
  const rawClean = exitCode === 0
    ? lines.map((line) => line.text.trimEnd()).filter((line) => line.trim()).join('\n')
    : undefined;
  const maxChars = rawClean !== undefined && rawClean.length <= 8_000 ? rawClean.length : undefined;
  if (typeof rule !== 'string') {
    const summary = rule.strategy.type === 'json'
      ? compressJson(lines, exitCode)
      : compressDeclarativeText(rule, lines, exitCode);
    if (summary !== undefined && (rawClean === undefined || summary.length < rawClean.length)) {
      return { rule: `custom:${rule.name}`, summary };
    }
    rule = fallback === 'generic' ? 'json' : fallback;
  }
  const apply: BuiltinCompressor = BUILTIN_COMPRESSORS[rule];
  const summary = apply(lines, exitCode, command, maxChars);
  if (summary === undefined) {
    const applyFallback: BuiltinCompressor = BUILTIN_COMPRESSORS[fallback];
    const fallbackSummary = applyFallback(lines, exitCode, command, maxChars) ?? '';
    return { rule: fallback, summary: capSummary(fallback, fallbackSummary, rawClean, maxChars) };
  }
  return { rule, summary: capSummary(rule, summary, rawClean, maxChars) };
}

function capSummary(rule: BuiltinRuleName, summary: string, raw?: string, maxChars?: number): string {
  return rule !== 'search' && raw !== undefined && maxChars !== undefined && summary.length > maxChars
    ? raw
    : summary;
}

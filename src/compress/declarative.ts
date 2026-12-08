import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { OutputLine } from '../store/artifacts.js';

const RULE_FILE = '.contextplane/rules.json';
const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_MATCH_CHARS = 4_096;
const RULE_NAME = /^[a-z][a-z0-9-]{0,47}$/;
const LINE_COUNT = z.number().int().min(0).max(25);
const strategy = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('head-tail'), head: LINE_COUNT.default(5), tail: LINE_COUNT.default(5) }),
  z.strictObject({ type: z.literal('error-lines'), pattern: z.string() }),
  z.strictObject({ type: z.literal('json') }),
]);
const ruleSchema = z.strictObject({
  name: z.string().regex(RULE_NAME),
  command: z.string(),
  strategy,
});
const configSchema = z.strictObject({ rules: z.array(ruleSchema).max(32) });

type Strategy = Exclude<z.infer<typeof strategy>, { type: 'error-lines' }> | { type: 'error-lines'; pattern: RegExp };

export interface DeclarativeRule {
  name: string;
  command: RegExp;
  strategy: Strategy;
}

// No groups, alternation, character classes or backreferences. At most one
// quantified atom is allowed, and only in a pattern anchored at the start.
const SAFE_REGEX_TOKENS = /\\[bBdDsSwW.^$`+*?()[\]{}|\\-]|[a-zA-Z0-9 ._/:@=,^-]|[$]|[*+?]/gy;

function compilePattern(pattern: string): RegExp {
  const invalid = () => new Error('Expected a safe regex of 1–128 characters (see rules.json syntax in README).');
  if (!pattern.length || pattern.length > 128) throw invalid();
  let repetitions = 0;
  SAFE_REGEX_TOKENS.lastIndex = 0;
  while (SAFE_REGEX_TOKENS.lastIndex < pattern.length) {
    const token = SAFE_REGEX_TOKENS.exec(pattern)?.[0];
    if (!token) throw invalid();
    if (token === '*' || token === '+' || token === '?') repetitions += 1;
  }
  if (repetitions && (!pattern.startsWith('^') || repetitions > 1)) throw invalid();
  try {
    return new RegExp(pattern, 'i');
  } catch {
    throw invalid();
  }
}

export function readBoundedFile(file: string, limit: number): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error(`Expected a regular file of at most ${limit} bytes.`);
    const bytes = Buffer.alloc(Math.min(stat.size, limit) + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (!read) return bytes.toString('utf8', 0, length);
      length += read;
    }
    throw new Error('File grew while it was being read.');
  } finally {
    closeSync(fd);
  }
}

export function readDeclarativeRules(file: string): DeclarativeRule[] {
  const value: unknown = JSON.parse(readBoundedFile(file, MAX_CONFIG_BYTES).replace(/^\uFEFF/, ''));
  const { rules } = configSchema.parse(value);
  const names = new Set<string>();
  return rules.map((rule) => {
    if (names.has(rule.name)) throw new Error(`Duplicate rule name: ${rule.name}`);
    names.add(rule.name);
    try {
      return {
        name: rule.name,
        command: compilePattern(rule.command),
        strategy: rule.strategy.type === 'error-lines'
          ? { type: 'error-lines', pattern: compilePattern(rule.strategy.pattern) }
          : rule.strategy,
      };
    } catch (error) {
      throw new Error(`Rule ${rule.name}: ${(error as Error).message}`, { cause: error });
    }
  });
}

export function loadDeclarativeRules(cwd: string): DeclarativeRule[] {
  try {
    return readDeclarativeRules(resolve(cwd, RULE_FILE));
  } catch {
    return [];
  }
}

export function matchesDeclarativeRule(rule: DeclarativeRule, command: string): boolean {
  return command.length <= MAX_MATCH_CHARS && rule.command.test(command.trim());
}

export function compressDeclarativeText(
  rule: DeclarativeRule,
  lines: OutputLine[],
  exitCode: number,
): string | undefined {
  const { strategy } = rule;
  if (strategy.type === 'json' || exitCode !== 0 || lines.some((line) => line.stream === 'stderr')) return;
  const formatted = (index: number) => `L${index + 1}: ${lines[index].text}`;
  const out = [`[custom:${rule.name}] exit=${exitCode} raw_lines=${lines.length}`];
  if (strategy.type === 'head-tail') {
    const { head, tail } = strategy;
    if (lines.length <= head + tail) return;
    for (let i = 0; i < head; i += 1) out.push(formatted(i));
    out.push(`... (${lines.length - head - tail} lines omitted; use fetch_chunk) ...`);
    for (let i = lines.length - tail; i < lines.length; i += 1) out.push(formatted(i));
  } else {
    for (let i = 0; i < lines.length; i += 1) {
      // Test a whole line so the end anchor cannot match a truncated prefix.
      if (lines[i].text.length > MAX_MATCH_CHARS) return;
      if (strategy.pattern.test(lines[i].text)) out.push(formatted(i));
    }
    if (out.length === 1 || out.length === lines.length + 1) return;
    out.push(`(${out.length - 1} matching lines; use fetch_chunk for full output)`);
  }
  return out.join('\n');
}

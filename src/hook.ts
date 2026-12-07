import { readFileSync } from 'node:fs';
import { isStandaloneHookCommand, selectHookRule, selectRule } from './compress/registry.js';

const SHELL_TOOL_NAMES = new Set(['bash', 'shell', 'runcommand']);

function getHookRewrite(command: string) {
  const trimmed = command.trim();
  const builtinRule = selectHookRule(command);
  if (!builtinRule) {
    if (!isStandaloneHookCommand(command)) return undefined;
    const lower = trimmed.toLowerCase();
    const allowlist = process.env.CONTEXTPLANE_HOOK_ALLOWLIST ?? process.env.CGK_HOOK_ALLOWLIST;
    const prefixes = allowlist?.split(',') ?? [];
    const allowed = prefixes.some((entry) => {
      const prefix = entry.trim().toLowerCase();
      return prefix.length > 0
        && lower.startsWith(prefix)
        && (lower.length === prefix.length || /\s/.test(lower[prefix.length]));
    });
    if (!allowed) return undefined;
  }

  return {
    rule: builtinRule ?? selectRule(trimmed),
    command: `contextplane run ${trimmed}`,
  };
}

/** Returns true for standalone commands enabled by a built-in rule or the allowlist. */
export function shouldRewriteCommand(command: string): boolean {
  return getHookRewrite(command) !== undefined;
}

/** Prints the PreToolUse hook decision without running the command. */
export function runHookTestCli(command: string): void {
  const rewrite = getHookRewrite(command);
  if (rewrite) {
    process.stdout.write(`Would rewrite (rule: ${rewrite.rule})\n${rewrite.command}\n`);
  } else {
    process.stdout.write('Would pass through\n');
  }
}

/**
 * Processes a PreToolUse hook JSON payload from stdin.
 * Returns a JSON string rewriting `tool_input.command` when allowlisted, or `null` to pass through.
 */
export function handlePreToolUseHook(rawStdin: string): string | null {
  let payload: unknown;
  try {
    payload = JSON.parse(rawStdin);
  } catch {
    return null;
  }

  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const toolName = typeof record.tool_name === 'string' ? record.tool_name.toLowerCase() : '';
  if (!SHELL_TOOL_NAMES.has(toolName)) return null;

  const toolInput = record.tool_input;
  if (!toolInput || typeof toolInput !== 'object') return null;
  const inputRecord = toolInput as Record<string, unknown>;
  const command = typeof inputRecord.command === 'string' ? inputRecord.command : '';
  const rewrite = getHookRewrite(command);
  if (!rewrite) return null;

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: {
        ...inputRecord,
        command: rewrite.command,
      },
    },
  });
}

/** Reads stdin for `contextplane hook pre-tool-use` and writes rewrite JSON if matched. */
export async function runPreToolUseHookCli(): Promise<void> {
  const raw = readFileSync(0, 'utf8');
  const output = handlePreToolUseHook(raw);
  if (output !== null) {
    process.stdout.write(`${output}\n`);
  }
}

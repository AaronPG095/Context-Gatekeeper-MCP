import { readFileSync } from 'node:fs';
import { selectHookRule } from './compress/registry.js';

const SHELL_TOOL_NAMES = new Set(['bash', 'shell', 'runcommand']);

/** Returns true only for standalone, proven summary-sufficient commands. */
export function shouldRewriteCommand(command: string): boolean {
  return selectHookRule(command) !== undefined;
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
  if (!shouldRewriteCommand(command)) return null;

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: {
        ...inputRecord,
        command: `context-gatekeeper-mcp run ${command.trim()}`,
      },
    },
  });
}

/** Reads stdin for `context-gatekeeper-mcp hook pre-tool-use` and writes rewrite JSON if matched. */
export async function runPreToolUseHookCli(): Promise<void> {
  const raw = readFileSync(0, 'utf8');
  const output = handlePreToolUseHook(raw);
  if (output !== null) {
    process.stdout.write(`${output}\n`);
  }
}

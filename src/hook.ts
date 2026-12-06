import { readFileSync } from 'node:fs';

const SHELL_TOOL_NAMES = new Set(['bash', 'shell', 'runcommand']);
const DISALLOWED_SHELL_SYNTAX_RE = /&&|\|\||[;|><`&\r\n]|\$\(/;
const WRAPPED_COMMAND_RE = /^(?:npx\s+(?:-y\s+)?)?context-gatekeeper-mcp\b/i;

const ALLOWLISTED_PATTERNS: RegExp[] = [
  /^(?:dotnet|vitest|tsc|pytest)(?:\s|$)/i,
  /^(?:npx|pnpm\s+exec|npm\s+exec)(?:\s+--no-install|\s+-y)?\s+(?:vitest|tsc)(?:\s|$)/i,
  /^node(?:\s+--[\w=-]+)*\s+\S*(?:typescript[\\/]+bin[\\/]+tsc|vitest[\\/]+vitest\.mjs)(?:\s|$)/i,
];

/** Returns true only for standalone, proven summary-sufficient commands. */
export function shouldRewriteCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (DISALLOWED_SHELL_SYNTAX_RE.test(trimmed)) return false;
  if (WRAPPED_COMMAND_RE.test(trimmed)) return false;
  return ALLOWLISTED_PATTERNS.some((pattern) => pattern.test(trimmed));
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

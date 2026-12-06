import { describe, expect, it } from 'vitest';
import { handlePreToolUseHook, shouldRewriteCommand } from '../src/hook.js';

describe('shouldRewriteCommand', () => {
  it('rewrites standalone allowlisted commands', () => {
    expect(shouldRewriteCommand('dotnet test MyApp.sln')).toBe(true);
    expect(shouldRewriteCommand('vitest run')).toBe(true);
    expect(shouldRewriteCommand('tsc --noEmit')).toBe(true);
    expect(shouldRewriteCommand('pytest -q')).toBe(true);
    expect(shouldRewriteCommand('npx vitest run')).toBe(true);
    expect(shouldRewriteCommand('pnpm exec tsc --noEmit')).toBe(true);
    expect(shouldRewriteCommand('npm exec -- tsc --noEmit')).toBe(false);
    expect(shouldRewriteCommand('node ./node_modules/vitest/vitest.mjs run')).toBe(true);
    expect(shouldRewriteCommand('node node_modules/typescript/bin/tsc --noEmit')).toBe(true);
  });

  it('rejects non-allowlisted commands', () => {
    expect(shouldRewriteCommand('git status')).toBe(false);
    expect(shouldRewriteCommand('rg foo src')).toBe(false);
    expect(shouldRewriteCommand('npm test')).toBe(false);
    expect(shouldRewriteCommand('')).toBe(false);
  });

  it('rejects shell chaining, pipes, redirects, subshells, and already-wrapped commands', () => {
    expect(shouldRewriteCommand('vitest run && git status')).toBe(false);
    expect(shouldRewriteCommand('vitest run || true')).toBe(false);
    expect(shouldRewriteCommand('tsc --noEmit; echo done')).toBe(false);
    expect(shouldRewriteCommand('pytest | head -n 20')).toBe(false);
    expect(shouldRewriteCommand('dotnet build > build.log')).toBe(false);
    expect(shouldRewriteCommand('pytest $(echo -q)')).toBe(false);
    expect(shouldRewriteCommand('tsc `pwd`')).toBe(false);
    expect(shouldRewriteCommand('vitest run &')).toBe(false);
    expect(shouldRewriteCommand('vitest run\ngit status')).toBe(false);
    expect(shouldRewriteCommand('context-gatekeeper-mcp run vitest run')).toBe(false);
    expect(shouldRewriteCommand('npx -y context-gatekeeper-mcp run tsc --noEmit')).toBe(false);
  });
});

describe('handlePreToolUseHook', () => {
  it('rewrites allowlisted shell tool calls', () => {
    const out = handlePreToolUseHook(
      JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: '  vitest run  ', timeout: 5000 },
      }),
    );
    expect(out).not.toBeNull();
    const parsed = JSON.parse(out!);
    expect(parsed).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: {
          command: 'context-gatekeeper-mcp run vitest run',
          timeout: 5000,
        },
      },
    });
  });

  it('passes through non-shell tools, non-allowlisted commands, and invalid JSON', () => {
    expect(
      handlePreToolUseHook(
        JSON.stringify({ tool_name: 'Read', tool_input: { command: 'vitest run' } }),
      ),
    ).toBeNull();
    expect(
      handlePreToolUseHook(
        JSON.stringify({ tool_name: 'Shell', tool_input: { command: 'git diff' } }),
      ),
    ).toBeNull();
    expect(handlePreToolUseHook('{invalid-json')).toBeNull();
  });
});

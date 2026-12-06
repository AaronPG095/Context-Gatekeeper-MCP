import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { selectRule } from '../src/compress/registry.js';
import { handlePreToolUseHook, shouldRewriteCommand } from '../src/hook.js';

describe('shouldRewriteCommand', () => {
  it.each([
    ['dotnet test MyApp.sln', 'dotnet'],
    ['vitest run tsc --test', 'vitest'],
    ['tsc --noEmit vitest.config.ts', 'tsc'],
    ['pytest -q test_vitest.py', 'pytest'],
    ['npx vitest run', 'vitest'],
    ['pnpm exec tsc --noEmit', 'tsc'],
    ['node --no-warnings ./node_modules/vitest/vitest.mjs run', 'vitest'],
    ['node --no-warnings node_modules/typescript/bin/tsc --noEmit', 'tsc'],
  ])('rewrites %s and selects the %s compressor', (command, rule) => {
    expect(shouldRewriteCommand(command)).toBe(true);
    expect(selectRule(command)).toBe(rule);
  });

  it('rejects non-allowlisted commands', () => {
    expect(shouldRewriteCommand('git status')).toBe(false);
    expect(shouldRewriteCommand('rg foo src')).toBe(false);
    expect(shouldRewriteCommand('npm test')).toBe(false);
    expect(shouldRewriteCommand('npm exec -- tsc --noEmit')).toBe(false);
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

  it.each([
    'dotnet --info',
    'echo vitest run',
    'context-gatekeeper-mcp run vitest run',
    'npx -y context-gatekeeper-mcp run tsc --noEmit',
    'vitest run && pytest -q',
    'pytest | head -n 20',
  ])('leaves %s unrewritten and selects the generic compressor', (command) => {
    expect(shouldRewriteCommand(command)).toBe(false);
    expect(selectRule(command)).toBe('generic');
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

describe('CLI run', () => {
  const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const literalArgs = [' two words ', '--label="quoted words"', "it's literal", '', 'C:\\two words\\', '$HOME | %PATH%'];
  const printArgs = 'JSON.stringify(process.argv.slice(1))';
  const runCli = (args: string[]) => execFileSync(
    process.execPath,
    ['--no-warnings', '--import', 'tsx', cliPath, '--db', ':memory:', 'run', ...args],
    { encoding: 'utf8' },
  ).split(/\r?\n/)[1];

  it.each([
    {
      name: 'preserves individual argument values',
      args: [process.execPath, '-p', printArgs, '--', ...literalArgs],
      expected: JSON.stringify(literalArgs),
    },
    {
      name: 'executes a single string as shell text',
      args: ['node -p "process.argv[1]" "one argument"'],
      expected: 'one argument',
    },
  ])('$name', ({ args, expected }) => {
    expect(runCli(args)).toBe(expected);
  });

  it.runIf(process.platform === 'win32')('preserves arguments through Windows package shims', () => {
    const shim = fileURLToPath(new URL('../node_modules/.bin/tsx.cmd', import.meta.url));
    const args = [shim, '-e', `console.log(${printArgs})`, '--', ...literalArgs];
    expect(runCli(args)).toBe(JSON.stringify(literalArgs));
  });
});

import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectHookRule, selectRule } from '../src/compress/registry.js';
import { handlePreToolUseHook, shouldRewriteCommand } from '../src/hook.js';

const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

beforeEach(() => {
  vi.stubEnv('CONTEXTPLANE_HOOK_ALLOWLIST', undefined);
  vi.stubEnv('CGK_HOOK_ALLOWLIST', undefined);
});
afterEach(() => vi.unstubAllEnvs());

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
    ['go test ./...', 'go'],
    ['go build ./...', 'go'],
    ['go vet ./...', 'go'],
    ['node --test test.js', 'node-test'],
    ['node --no-warnings --test test.js', 'node-test'],
    ['node --test node_modules/vitest/vitest.mjs', 'node-test'],
    ['cargo test --workspace', 'cargo'],
    ['cargo build', 'cargo'],
    ['cargo check', 'cargo'],
    ['cargo +stable clippy', 'cargo'],
    ['rg "hello(world)" src', 'search'],
    ['git grep -n hello', 'search'],
  ])('rewrites %s and selects the %s compressor', (command, rule) => {
    expect(shouldRewriteCommand(command)).toBe(true);
    expect(selectHookRule(command)).toBe(rule);
    expect(selectRule(command)).toBe(rule);
  });

  it('rejects non-allowlisted commands', () => {
    expect(shouldRewriteCommand('git status')).toBe(false);
    expect(shouldRewriteCommand('git grep-extra foo')).toBe(false);
    expect(shouldRewriteCommand('rgrep foo src')).toBe(false);
    expect(shouldRewriteCommand('go run main.go')).toBe(false);
    expect(shouldRewriteCommand('node script.js --test')).toBe(false);
    expect(shouldRewriteCommand('cargo run')).toBe(false);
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
    expect(shouldRewriteCommand('go test\r\n')).toBe(false);
    expect(shouldRewriteCommand('rg (git status)')).toBe(false);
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

describe('CONTEXTPLANE_HOOK_ALLOWLIST', () => {
  beforeEach(() => {
    vi.stubEnv('CONTEXTPLANE_HOOK_ALLOWLIST', [
      ' npm test ', 'echo', '', 'npx', 'npx.ps1', 'pnpm',
      'contextplane', 'ctxplane', 'ctxplane.cmd', 'context-gatekeeper-mcp',
      'context-gatekeeper-mcp.ps1', 'node', 'C:\\nodejs\\node.exe',
    ].join(','));
  });

  it('adds trimmed command prefixes and requires a token boundary', () => {
    expect(shouldRewriteCommand('  NPM TEST -- --run  ')).toBe(true);
    expect(shouldRewriteCommand('echo hello')).toBe(true);
    expect(shouldRewriteCommand('npm testing')).toBe(false);
    expect(shouldRewriteCommand('echoes hello')).toBe(false);
    expect(shouldRewriteCommand('git status')).toBe(false);
    expect(shouldRewriteCommand('go vet ./...')).toBe(true);
  });

  it.each([
    'echo first | head',
    'echo first && echo second',
    'echo first; echo second',
    'echo first > output.txt',
    'echo $(git status)',
    'echo (git status)',
    'echo first\necho second',
    'echo first\n',
    'contextplane run go test',
    'ctxplane run go test',
    'ctxplane.cmd run go test',
    'npx -y contextplane@1.0.0 run go test',
    'pnpm exec ctxplane run go test',
    'context-gatekeeper-mcp run go test',
    'context-gatekeeper-mcp.ps1 run go test',
    'npx -y context-gatekeeper-mcp@1.0.0 run go test',
    'npx.ps1 -y context-gatekeeper-mcp run go test',
    'pnpm exec context-gatekeeper-mcp run go test',
    'node --no-warnings dist/src/cli.js run "go test"',
    'C:\\nodejs\\node.exe dist\\src\\cli.js run "go test"',
  ])('passes through %j even with a matching prefix', (command) => {
    expect(shouldRewriteCommand(command)).toBe(false);
  });

  it('routes matching commands through the live hook', () => {
    const output = handlePreToolUseHook(JSON.stringify({
      tool_name: 'Bash',
      tool_input: { command: 'echo hello' },
    }));
    expect(JSON.parse(output!)).toMatchObject({
      hookSpecificOutput: { updatedInput: { command: 'contextplane run echo hello' } },
    });
  });

  it('uses the legacy allowlist only when the new one is unset', () => {
    vi.stubEnv('CGK_HOOK_ALLOWLIST', 'git status');
    expect(shouldRewriteCommand('git status')).toBe(false);
    vi.stubEnv('CONTEXTPLANE_HOOK_ALLOWLIST', '');
    expect(shouldRewriteCommand('git status')).toBe(false);
    vi.stubEnv('CONTEXTPLANE_HOOK_ALLOWLIST', undefined);
    expect(shouldRewriteCommand('git status')).toBe(true);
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
          command: 'contextplane run vitest run',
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

describe('CLI hook test', () => {
  const runCli = (...args: string[]) => execFileSync(
    process.execPath,
    ['--no-warnings', '--import', 'tsx', cliPath, ...args],
    { encoding: 'utf8' },
  );

  it('reports the compressor and rewritten command for a single command string', () => {
    expect(runCli('hook', 'test', '  cargo check --workspace  ')).toBe(
      'Would rewrite (rule: cargo)\ncontextplane run cargo check --workspace\n',
    );
  });

  it('accepts separate arguments and preserves argument boundaries', () => {
    expect(runCli('hook', 'test', 'git', 'grep', 'two words')).toBe(
      "Would rewrite (rule: search)\ncontextplane run git grep 'two words'\n",
    );
  });

  it('reports passthrough for a pipeline', () => {
    expect(runCli('hook', 'test', 'rg pattern | head')).toBe('Would pass through\n');
  });

  it('honors extra prefixes without running the underlying command', () => {
    vi.stubEnv('CGK_HOOK_ALLOWLIST', 'node -e');
    expect(runCli('hook', 'test', 'node -e "process.exit(91)"')).toBe(
      'Would rewrite (rule: generic)\ncontextplane run node -e "process.exit(91)"\n',
    );
  });

  it('lists the dry run in help', () => {
    const result = spawnSync(
      process.execPath,
      ['--no-warnings', '--import', 'tsx', cliPath, '--help'],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('contextplane hook test <command...>');
    expect(result.stderr).toContain('ctxplane');
  });
});

describe('CLI run', () => {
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

import { spawn, type ChildProcess, type SpawnOptionsWithStdioTuple } from 'node:child_process';
import { createRequire } from 'node:module';
import type { OutputLine } from '../store/artifacts.js';
import { CommandCapture } from './capture.js';

export { stripAnsi } from './capture.js';

const spawnWithArgv: typeof spawn = createRequire(import.meta.url)('cross-spawn');

export interface RunCommandOptions {
  argv?: readonly string[];
  cwd?: string;
  timeoutMs?: number;
  boundedCapture?: boolean;
}

export interface RunCommandResult {
  command: string;
  cwd: string;
  exitCode: number;
  durationMs: number;
  lines: OutputLine[];
  /** Present for spilled output. The caller must dispose it after ingestion. */
  capture?: CommandCapture;
}

/**
 * Executes a shell command cleanly on Windows (PowerShell) and POSIX (`/bin/sh`),
 * normalizing ANSI/CR noise and returning ordered stdout/stderr lines.
 */
export async function runCommand(
  command: string,
  options: RunCommandOptions = {},
): Promise<RunCommandResult> {
  const cwd = options.cwd ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 120_000;
  const startedAt = Date.now();

  const isWindows = process.platform === 'win32';
  const shell = isWindows ? 'powershell.exe' : '/bin/sh';
  const shellCommand = isWindows && options.argv && command.startsWith("'") ? `& ${command}` : command;
  const args = isWindows
    ? ['-NoProfile', '-NonInteractive', '-Command', shellCommand]
    : ['-c', command];
  const [executable, ...nativeArgs] = options.argv ?? [];
  const useArgv = executable && !/\.ps1$/i.test(executable);
  const spawnOptions: SpawnOptionsWithStdioTuple<'ignore', 'pipe', 'pipe'> = {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  };

  return new Promise<RunCommandResult>((resolve, reject) => {
    const child = useArgv
      ? spawnWithArgv(executable, nativeArgs, spawnOptions)
      : spawn(shell, args, spawnOptions);

    const capture = new CommandCapture(options.boundedCapture === true);
    let timedOut = false;
    let settled = false;
    let closed = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            killTree(child);
          }, timeoutMs)
        : undefined;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.stdout.destroy();
      child.stderr.destroy();
      if (!closed) killTree(child);
      let failure = error;
      try {
        capture.dispose();
      } catch (cleanupError) {
        failure = new AggregateError([error, cleanupError], String(error));
      }
      if (closed) reject(failure);
      else child.once('close', () => reject(failure));
    };

    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream].on('data', (chunk: Buffer) => {
        try {
          capture.push(stream, chunk);
        } catch (error) {
          fail(error);
        }
      });
      child[stream].on('error', fail);
    }

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      if (useArgv && err.code === 'ENOENT') {
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(runCommand(shellCommand, { ...options, argv: undefined }).then((result) => ({ ...result, command })));
        return;
      }
      fail(err);
    });

    child.on('close', (code) => {
      closed = true;
      if (settled) return;
      if (timer) clearTimeout(timer);
      try {
        capture.finish(timedOut ? timeoutMs : undefined);
      } catch (error) {
        fail(error);
        return;
      }
      settled = true;
      resolve({
        command,
        cwd,
        exitCode: timedOut ? 124 : (code ?? 1),
        durationMs: Date.now() - startedAt,
        lines: capture.lines,
        ...(capture.spilled ? { capture } : {}),
      });
    });
  });
}

function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.on('error', () => child.kill('SIGKILL'));
    killer.on('exit', (code) => {
      if (code !== 0) child.kill('SIGKILL');
    });
    return;
  }
  child.kill('SIGKILL');
}

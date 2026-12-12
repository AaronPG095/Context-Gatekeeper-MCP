import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { openDatabase } from '../src/store/db.js';
import { TelemetryStore } from '../src/store/telemetry.js';

const cli = resolve('dist/src/cli.js');

function record(dbPath: string, sessionId: string, returnedChars: number, createdAt: number): void {
  const db = openDatabase(dbPath);
  try {
    new TelemetryStore(db).recordEvent({
      tool: 'repo_map', target: '.', baselineChars: returnedChars, returnedChars, durationMs: 1,
      sessionId, createdAt,
    });
  } finally {
    db.close();
  }
}

async function readSseEvent(reader: ReadableStreamDefaultReader<Uint8Array>, pending = ''): Promise<{ json: string; rest: string }> {
  let text = pending;
  while (true) {
    const boundary = text.indexOf('\n\n');
    if (boundary >= 0) {
      const frame = text.slice(0, boundary);
      const rest = text.slice(boundary + 2);
      const data = frame.split('\n').find((line) => line.startsWith('data: '));
      if (data) return { json: data.slice(6), rest };
      text = rest;
      continue;
    }
    const { value, done } = await reader.read();
    if (done) throw new Error('SSE stream closed before the next snapshot.');
    text += new TextDecoder().decode(value, { stream: true });
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); }),
  ]).finally(() => clearTimeout(timer!));
}

it('serves selected-session budget snapshots and streams live ledger changes over loopback', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cgk-ledger-feed-'));
  const dbPath = join(dir, 'telemetry.db');
  writeFileSync(join(dir, 'AGENTS.md'), 'stable prompt instructions\n');
  record(dbPath, 'alpha', 400, 1);
  record(dbPath, 'beta', 2_400, 2);
  const baseArgs = [cli, '--root', dir, '--db', dbPath];
  const oneShot = (sessionId: string) => JSON.parse(execFileSync(process.execPath, [
    ...baseArgs, 'ledger', '--budget', '500', '--session', sessionId, '--json',
  ], { encoding: 'utf8' })) as Record<string, unknown>;

  let child: ReturnType<typeof spawn> | undefined;
  let bodyReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    expect(oneShot('alpha')).toMatchObject({
      schemaVersion: 1,
      sessionId: 'alpha',
      estimatedReturnedTokens: 100,
      limit: 500,
      remaining: 400,
      threshold: null,
      advisoryAction: 'continue',
      promptCacheStable: true,
    });
    expect(oneShot('beta')).toMatchObject({ sessionId: 'beta', estimatedReturnedTokens: 600, remaining: 0, threshold: 100 });
    expect(() => execFileSync(process.execPath, [...baseArgs, 'ledger', '--budget', '0'], { encoding: 'utf8' })).toThrow();

    child = spawn(process.execPath, [...baseArgs, 'ledger', '--budget', '500', '--session', 'alpha', '--serve', '0'], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => { stderr += chunk; });
    const url = await new Promise<string>((resolveUrl, reject) => {
      const deadline = setTimeout(() => reject(new Error(`Feed did not start: ${stderr}`)), 5_000);
      const check = () => {
        const match = stderr.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) {
          clearTimeout(deadline);
          resolveUrl(match[1]);
        } else if (child?.exitCode !== null) {
          clearTimeout(deadline);
          reject(new Error(`Feed exited early: ${stderr}`));
        }
      };
      child?.stderr?.on('data', check);
      child?.once('exit', check);
    });

    const initialResponse = await fetch(`${url}/budget`);
    expect(initialResponse.status).toBe(200);
    expect(await initialResponse.json()).toMatchObject({ sessionId: 'alpha', estimatedReturnedTokens: 100, limit: 500 });
    const crossOrigin = await fetch(`${url}/budget`, { headers: { origin: 'https://example.test' } });
    expect(crossOrigin.status).toBe(403);

    const events = await fetch(`${url}/events`);
    expect(events.status).toBe(200);
    bodyReader = events.body!.getReader();
    const initial = await readSseEvent(bodyReader);
    expect(JSON.parse(initial.json)).toMatchObject({ sessionId: 'alpha', estimatedReturnedTokens: 100 });

    record(dbPath, 'alpha', 1_600, 3);
    const updated = await withTimeout(readSseEvent(bodyReader, initial.rest), 5_000, 'Timed out waiting for live budget update.');
    expect(JSON.parse(updated.json)).toMatchObject({
      sessionId: 'alpha',
      estimatedReturnedTokens: 500,
      remaining: 0,
      threshold: 100,
      advisoryAction: 'limit_reached',
    });
  } finally {
    await bodyReader?.cancel().catch(() => undefined);
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await withTimeout(once(child, 'exit'), 5_000, 'Feed did not shut down after SIGTERM.');
    }
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

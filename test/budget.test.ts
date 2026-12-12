import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase } from '../src/store/db.js';
import { TelemetryStore } from '../src/store/telemetry.js';
import { createBudgetReader } from '../src/store/budget.js';

it('returns a live, versioned advisory snapshot and tracks prompt cache stability', () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'cgk-budget-'));
  const dbPath = join(rootDir, 'telemetry.db');
  const agentsPath = join(rootDir, 'AGENTS.md');
  try {
    writeFileSync(agentsPath, 'Use stable workspace instructions.\n');
    const db = openDatabase(dbPath);
    try {
      const telemetry = new TelemetryStore(db);
      telemetry.recordEvent({
        tool: 'repo_map', target: '.', baselineChars: 400, returnedChars: 320, durationMs: 1, sessionId: 'budget-test',
      });
      const readBudget = createBudgetReader({ rootDir, dbPath, sessionId: 'budget-test', budget: 100 });
      const first = readBudget();
      expect(first).toMatchObject({
        schemaVersion: 1,
        sessionId: 'budget-test',
        estimatedReturnedTokens: 80,
        limit: 100,
        remaining: 20,
        threshold: 80,
        advisoryAction: 'approaching_limit',
        promptCacheStable: true,
      });
      expect(first.promptCacheFingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(JSON.stringify(first)).not.toContain(rootDir);
      expect(JSON.stringify(first)).not.toContain('Use stable workspace instructions.');

      writeFileSync(agentsPath, 'Changed stable workspace instructions.\n');
      telemetry.recordEvent({
        tool: 'repo_map', target: '.', baselineChars: 100, returnedChars: 80, durationMs: 1, sessionId: 'budget-test',
      });
      expect(readBudget()).toMatchObject({
        estimatedReturnedTokens: 100,
        remaining: 0,
        threshold: 100,
        advisoryAction: 'limit_reached',
        promptCacheStable: false,
      });
    } finally {
      db.close();
    }
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

it('does not create a missing telemetry database and rejects an invalid limit', () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'cgk-budget-empty-'));
  const dbPath = join(rootDir, 'missing.db');
  try {
    expect(() => createBudgetReader({ rootDir, dbPath, budget: 0 })).toThrow(RangeError);
    expect(existsSync(dbPath)).toBe(false);
    expect(createBudgetReader({ rootDir, dbPath, budget: 100 })()).toMatchObject({
      sessionId: null,
      estimatedReturnedTokens: 0,
      remaining: 100,
      threshold: null,
      advisoryAction: 'continue',
      promptCacheStable: true,
    });
    expect(existsSync(dbPath)).toBe(false);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSessionLedger } from './ledger.js';
import { telemetryDbPaths } from './telemetry-query.js';

export interface BudgetReaderOptions {
  rootDir: string;
  dbPath?: string;
  all?: boolean;
  sessionId?: string;
  budget: number;
}

export interface BudgetSnapshot {
  schemaVersion: 1;
  sessionId: string | null;
  estimatedReturnedTokens: number;
  limit: number;
  remaining: number;
  threshold: 80 | 100 | null;
  advisoryAction: 'continue' | 'approaching_limit' | 'limit_reached';
  promptCacheFingerprint: string;
  promptCacheStable: boolean;
}

const MISSING_AGENTS_FINGERPRINT = createHash('sha256').update('missing:AGENTS.md').digest('hex');

function promptCacheFingerprint(rootDir: string): string {
  const agentsPath = join(rootDir, 'AGENTS.md');
  let info;
  try {
    info = lstatSync(agentsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return MISSING_AGENTS_FINGERPRINT;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) return MISSING_AGENTS_FINGERPRINT;
  return createHash('sha256').update(readFileSync(agentsPath)).digest('hex');
}

/**
 * Creates a synchronous, live budget reader for a workspace session.
 * The snapshot contains estimates and advisory thresholds; it does not enforce a limit.
 */
export function createBudgetReader(options: BudgetReaderOptions): () => BudgetSnapshot {
  if (!Number.isSafeInteger(options.budget) || options.budget <= 0) {
    throw new RangeError('budget must be a positive safe integer');
  }

  let firstFingerprint: string | undefined;
  return () => {
    const fingerprint = promptCacheFingerprint(options.rootDir);
    firstFingerprint ??= fingerprint;

    const paths = telemetryDbPaths(options.rootDir, options.dbPath, options.all ? 'both' : 'workspace');
    const ledger = readSessionLedger(paths, options.sessionId);
    const estimatedReturnedTokens = ledger.totals.returnedTokens;
    const ratio = estimatedReturnedTokens / options.budget;
    const threshold: BudgetSnapshot['threshold'] = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : null;

    return {
      schemaVersion: 1,
      sessionId: ledger.sessionId,
      estimatedReturnedTokens,
      limit: options.budget,
      remaining: Math.max(0, options.budget - estimatedReturnedTokens),
      threshold,
      advisoryAction: threshold === 100 ? 'limit_reached' : threshold === 80 ? 'approaching_limit' : 'continue',
      promptCacheFingerprint: fingerprint,
      promptCacheStable: fingerprint === firstFingerprint,
    };
  };
}

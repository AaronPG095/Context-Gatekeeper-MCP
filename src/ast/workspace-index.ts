import type { SymbolStore } from '../store/symbols.js';
import { indexFile, indexWorkspace } from './indexer.js';

/** Coordinates on-demand refreshes for a server workspace. */
export class WorkspaceIndex {
  private lastIndexedAt: number | undefined;
  private inFlight: Promise<void> | undefined;

  constructor(
    private readonly store: SymbolStore,
    private readonly rootDir: string,
    private readonly ttlMs: number,
  ) {}

  async ensureIndexed(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (this.lastIndexedAt !== undefined && Date.now() - this.lastIndexedAt < this.ttlMs) return;

    this.inFlight = indexWorkspace(this.store, this.rootDir)
      .then(() => { this.lastIndexedAt = Date.now(); })
      .finally(() => { this.inFlight = undefined; });
    return this.inFlight;
  }

  async refreshFile(file: string): Promise<void> {
    await this.inFlight;
    await indexFile(this.store, this.rootDir, file);
  }
}

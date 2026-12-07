import type { SymbolStore } from '../store/symbols.js';
import { WorkspaceWatcher } from '../store/watcher.js';
import { indexFile, indexWorkspace } from './indexer.js';

/** Coordinates on-demand refreshes for a server workspace. */
export class WorkspaceIndex {
  private lastIndexedAt: number | undefined;
  private inFlight: Promise<void> | undefined;
  private readonly watcher?: WorkspaceWatcher;

  constructor(
    private readonly store: SymbolStore,
    private readonly rootDir: string,
    private readonly ttlMs: number,
    watchDbPath?: string,
  ) {
    if (watchDbPath) {
      this.watcher = new WorkspaceWatcher(rootDir, watchDbPath);
      void this.watcher.ready.catch(() => {
        // On-demand indexing remains available if the watcher cannot start.
      });
    }
  }

  async ensureIndexed(): Promise<void> {
    if (this.watcher?.active) {
      try {
        await this.watcher.ready;
        if (this.watcher.active) return;
      } catch {
        // Fall back to the on-demand refresh.
      }
    }
    if (this.inFlight) return this.inFlight;
    if (this.lastIndexedAt !== undefined && Date.now() - this.lastIndexedAt < this.ttlMs) return;

    this.inFlight = indexWorkspace(this.store, this.rootDir)
      .then(() => { this.lastIndexedAt = Date.now(); })
      .finally(() => { this.inFlight = undefined; });
    return this.inFlight;
  }

  async refreshFile(file: string): Promise<void> {
    if (this.watcher?.active) return this.watcher.refresh(file);
    await this.inFlight;
    await indexFile(this.store, this.rootDir, file);
  }

  close(): Promise<void> | undefined {
    return this.watcher?.close();
  }
}

import { Worker } from 'node:worker_threads';

type WatchReply =
  | { type: 'ready' }
  | { type: 'fatal'; message: string }
  | { type: 'refreshed'; id: number; error?: string };

/** Owns a background indexer with its own SQLite connection. */
export class WorkspaceWatcher {
  readonly ready: Promise<void>;
  private readonly exited: Promise<void>;
  private readonly worker: Worker;
  private readonly refreshes = new Map<number, (error?: string) => void>();
  private nextId = 0;
  private stopped = false;

  constructor(rootDir: string, dbPath: string) {
    this.worker = new Worker(new URL('./watcher-worker.js', import.meta.url), {
      workerData: { rootDir, dbPath },
      execArgv: process.execArgv.filter((arg, index, args) =>
        !arg.startsWith('--input-type') && args[index - 1] !== '--input-type'),
    });
    this.exited = new Promise((resolve) => this.worker.once('exit', () => resolve()));
    this.ready = new Promise((resolve, reject) => {
      const fail = (message: string) => {
        this.stopped = true;
        reject(new Error(message));
        for (const complete of this.refreshes.values()) complete(message);
        this.refreshes.clear();
      };
      this.worker.on('error', (err) => {
        fail(err.message);
        console.error(`ContextPlane watcher: ${err.message}`);
      });
      this.worker.once('exit', () => fail('Workspace watcher stopped.'));
      this.worker.on('message', (reply: WatchReply) => {
        switch (reply.type) {
          case 'ready':
            resolve();
            break;
          case 'fatal':
            fail(reply.message);
            console.error(`ContextPlane watcher: ${reply.message}`);
            break;
          case 'refreshed':
            this.refreshes.get(reply.id)?.(reply.error);
            this.refreshes.delete(reply.id);
        }
      });
    });
  }

  get active(): boolean {
    return !this.stopped;
  }

  async refresh(file: string): Promise<void> {
    await this.ready;
    if (this.stopped) throw new Error('Workspace watcher stopped.');
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.refreshes.set(id, (error) => error ? reject(new Error(error)) : resolve());
      this.worker.postMessage({ type: 'refresh', id, file });
    });
  }

  close(): Promise<void> {
    if (!this.stopped) {
      this.stopped = true;
      this.worker.postMessage({ type: 'close' });
    }
    return this.exited;
  }
}

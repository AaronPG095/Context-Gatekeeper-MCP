import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Integration tests launch Node, PowerShell and watcher subprocesses.
    ...(process.platform === 'win32' && { maxWorkers: 2, testTimeout: 20_000 }),
  },
});

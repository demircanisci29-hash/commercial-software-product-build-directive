import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // Four workers are plenty and keep memory low on an 8 GB laptop.
    maxWorkers: 4,
    testTimeout: 15_000,
  },
});

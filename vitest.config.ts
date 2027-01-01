import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: ['tests/web/**', '**/node_modules/**'],
    testTimeout: 30_000,
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      // The starter of the built program, which program.test.ts runs as people would.
      exclude: ['src/cli/index.ts'],
      reporter: ['text', 'json'],
      reportsDirectory: 'node_modules/.cache/coverage/engine',
      thresholds: { 100: true },
    },
  },
});

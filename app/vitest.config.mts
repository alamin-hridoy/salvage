import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/core/**/*.ts'],
      reporter: ['text-summary', 'text'],
      // M1 acceptance: core/csv at 90% or more. Raise the rest of core as it fills in.
      thresholds: {
        'src/core/csv/**': { lines: 90, statements: 90, functions: 90, branches: 90 },
      },
    },
  },
});

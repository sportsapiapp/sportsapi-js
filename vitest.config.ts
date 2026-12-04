import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // `pnpm coverage`: the hand-written core; the generated methods are one-line calls into it.
    coverage: { include: ['src/core/**'] },
  },
});

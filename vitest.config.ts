import { defineConfig } from 'vitest/config';
import { enterWall } from './test/network/wall.ts';

// No test leaves the machine, the opt-in live test apart: SPORTSAPI_API_KEY=… TESTS_MAY_REACH_HOSTS=api.sportsapi.app
enterWall({ guard: 'test/network/guard.ts', withoutBwrap: true });

export default defineConfig({
  test: {
    setupFiles: ['./test/network/failOnTry.ts'],
    include: ['test/**/*.test.ts', 'test/**/*.test.mjs'],
    // `pnpm coverage`: the hand-written core; the generated methods are one-line calls into it.
    coverage: { include: ['src/core/**'] },
  },
});

import { afterAll, afterEach, beforeEach, expect } from 'vitest';
import type { Try } from './guard.ts';

/**
 * A setup file of every test file: a refused connection fails the test that made it, also when the code under test caught the
 * error or never awaited it. What is tried while a file loads, or after its last test, fails the file.
 */
const guard = globalThis.testNetworkGuard;
if (!guard) throw new Error('the network guard is not loaded in this worker (src/testing/network/wall.ts): no test runs without it');

guard.runner = true;
guard.where = () => {
  const { testPath, currentTestName } = expect.getState();
  return `${testPath?.split('/').slice(-3).join('/') ?? 'a test file'} > ${currentTestName ?? 'while loading'}`;
};

/** Takes the tries so far; a test that makes one on purpose (the guard's own) reads them with it. */
export const takeTries = (): Try[] => guard.tries.splice(0);

const check = (): void => {
  const tries = takeTries();
  if (tries.length > 0) throw new Error(`refused, tests stay on this machine:\n${[...new Set(tries.map((t) => `  ${t.target} — ${t.test}\n    by ${t.from || 'a library'}`))].join('\n')}`);
};
// For what a test starts: also what a `beforeAll` does, so from the start.
const name = (): void => {
  process.env.TESTS_RUNNING = guard.where();
};
name();
beforeEach(name);
afterEach(check);
afterAll(check);

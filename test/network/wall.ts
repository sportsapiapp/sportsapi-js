import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';

/**
 * The kernel's part of "tests never leave the machine": the whole test run (runner, workers, native clients, Chrome, shell
 * scripts, everything they start) lives in a network namespace whose only interface is its own loopback. Called first in
 * `vitest.config`, so every way to start a test goes through it: it starts the same command again inside `bwrap`. The proof of
 * being inside is the list of interfaces, not a flag. The loopback services of the host do
 * not exist in there either.
 *
 * The tries of processes that run no tests themselves (a script or server a test started) are read here after the run: one is
 * enough to fail it. The tests' own fail in `failOnTry.ts`.
 */
const BWRAP = '/usr/bin/bwrap';
const INSIDE_ENV = 'TESTS_INSIDE_WALL';
/** `guard.ts` reads them. */
const ALLOW_ENV = 'TESTS_MAY_REACH_HOSTS';
const LOG_ENV = 'TESTS_NETWORK_LOG';
const REFUSED_PORTS_ENV = 'TESTS_REFUSED_PORTS';

export interface WallOptions {
  /** `guard.ts`, from the subproject's folder. */
  guard: string;
  /** Loopback ports of services that act for real: refused by name, inside the wall and without it. */
  refusedPorts?: readonly number[];
  /** Only where the has no bwrap: there the guard alone holds. Default: no bwrap, no tests. */
  withoutBwrap?: boolean;
  /** A folder that is a disk of its own of so many bytes, for tests of a full disk. */
  smallDisk?: { path: string; bytes: number };
}

const onlyLoopback = (): boolean => Object.values(networkInterfaces()).every((list) => (list ?? []).every((a) => a.internal));

interface Line {
  target: string;
  test: string;
  runner: boolean;
}

export function enterWall({ guard, refusedPorts = [], withoutBwrap = false, smallDisk }: WallOptions): void {
  const byHand = process.env[ALLOW_ENV] ?? '';
  const noKernel = byHand !== '' || (withoutBwrap && !existsSync(BWRAP));
  if (process.env[INSIDE_ENV] === '1') {
    if (globalThis.testNetworkGuard === undefined || !(noKernel || onlyLoopback())) throw new Error('the network wall of the tests did not hold: no test runs');
    return;
  }
  if (!noKernel && !existsSync(BWRAP)) throw new Error(`tests run only without a network, and ${BWRAP} is missing (apt install bubblewrap)`);
  if (byHand) console.warn(`This run may reach ${byHand} (${ALLOW_ENV}): the kernel wall is off, the guard holds everything else.`);
  const dir = mkdtempSync(path.join(tmpdir(), 'tests-network-'));
  const log = path.join(dir, 'tries.jsonl');
  const self = [process.execPath, ...process.execArgv, ...process.argv.slice(1)];
  if (smallDisk) mkdirSync(smallDisk.path, { recursive: true });
  const disk = smallDisk ? ['--size', String(smallDisk.bytes), '--tmpfs', smallDisk.path] : [];
  const [file = '', ...args] = noKernel ? self : [BWRAP, '--unshare-net', '--die-with-parent', '--dev-bind', '/', '/', ...disk, '--', ...self];
  // `--require`, not `--import`: a worker thread runs only the first (Node 26).
  const load = `--require=${JSON.stringify(path.resolve(guard))}`;
  const r = spawnSync(file, args, { stdio: 'inherit', env: { ...process.env, [INSIDE_ENV]: '1', [LOG_ENV]: log, [REFUSED_PORTS_ENV]: refusedPorts.join(','), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} ${load}`.trim() } });
  const others = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line).filter((l) => !l.runner) : [];
  rmSync(dir, { recursive: true, force: true });
  if (r.error) throw r.error;
  if (others.length > 0) console.error(`\nFAILED: a process started by a test tried to leave the machine:\n${[...new Set(others.map((t) => `  ${t.target} — ${t.test}`))].join('\n')}`);
  process.exit(others.length > 0 ? r.status || 1 : (r.status ?? 1));
}

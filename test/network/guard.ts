/**
 * Loaded before anything else in EVERY Node process of a test run (`NODE_OPTIONS=--require`, set by `wall.ts`): the runner, its
 * workers, their worker threads and the Node children a test starts. It refuses each connection that is not to this machine,
 * and those to the loopback ports `wall.ts` names (services that act for real), at the point all of Node's clients share
 * (`net.Socket#connect`: http, https, http2, tls, fetch, undici, ws, database clients), and names the test and the host.
 *
 * The kernel wall (`wall.ts`) holds without this file; this one makes a try LOUD: each is kept, and `failOnTry.ts` fails the
 * test even when the code under test swallowed the error.
 *
 * Self-contained, erasable TypeScript: plain Node loads it.
 */
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { appendFileSync, existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';

/** Host names a run may reach, comma-separated. For a run by hand (Stripe test mode, an SDK's live test); no script sets it. */
const ALLOW_ENV = 'TESTS_MAY_REACH_HOSTS';
/** The file the tries of all the run's processes are written to. */
const LOG_ENV = 'TESTS_NETWORK_LOG';

/** Loopback ports refused all the same, comma-separated (`wall.ts`). */
const REFUSED_PORTS_ENV = 'TESTS_REFUSED_PORTS';

/** Programs whose purpose is the network; a test's own stub of one (outside the system folders) may run. */
const NETWORK_PROGRAMS = /^(curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|aws|wrangler|chrome|chromium|chromium-browser|google-chrome(-stable)?|chrome-headless-shell)$/;
/** The running test, for the processes it starts (`failOnTry.ts`). */
const RUNNING_ENV = 'TESTS_RUNNING';
const CALLERS = 3;
const SYSTEM_FOLDERS = /^\/(usr|bin|sbin|opt|snap)\//;

export interface Try {
  target: string;
  test: string;
  /** The project's own code that asked, nearest first. */
  from: string;
}

interface Shared {
  tries: Try[];
  /** The running test; set by `failOnTry.ts` in the runner's workers. */
  where: () => string;
  /** This process runs tests: its own tries fail them (`failOnTry.ts`); any other process's fail the run (`wall.ts`). */
  runner: boolean;
}

declare global {
  var testNetworkGuard: Shared | undefined;
}

const allowed = new Set((process.env[ALLOW_ENV] ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));

const refusedPorts = new Set((process.env[REFUSED_PORTS_ENV] ?? '').split(',').filter(Boolean).map(Number));

const bare = (host: string): string => host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
const isLoopback = (host: string): boolean => {
  const h = bare(host);
  return h === 'localhost' || h === '::1' || h === '::' || h === '0.0.0.0' || /^(::ffff:)?127\.\d+\.\d+\.\d+$/.test(h);
};

class NetworkRefused extends Error {
  readonly code = 'ERR_TEST_NETWORK';
  constructor(target: string, test: string) {
    super(`a test tried to leave the machine: ${target} (${test}). Stub the client (network/guard.ts)`);
    this.name = 'NetworkRefused';
  }
}

function install(shared: Shared): void {
  const refuse = (target: string): NetworkRefused => {
    const test = shared.where();
    const from = (new Error().stack ?? '').split('\n').slice(2).filter((l) => !/node_modules|node:|network\/guard/.test(l) && /:\d+:\d+/.test(l)).map((l) => l.replace(/^\s*at /, '').replace(`${process.cwd()}/`, '')).slice(0, CALLERS).join(' < ');
    shared.tries.push({ target, test, from });
    const log = process.env[LOG_ENV];
    if (log) appendFileSync(log, `${JSON.stringify({ target, test, from, runner: shared.runner })}\n`);
    return new NetworkRefused(target, test);
  };
  const mayReach = (host: string, port: number): boolean =>
    allowed.has(bare(host)) || (isLoopback(host) && !refusedPorts.has(port));

  type Connect = (this: net.Socket, ...args: unknown[]) => net.Socket;
  const proto = net.Socket.prototype as unknown as { connect: Connect };
  const connect = proto.connect;
  proto.connect = function (...args) {
    // `net.connect` hands over its arguments already normalized: one array [options, callback].
    const list = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
    const first = list[0];
    const o = (typeof first === 'object' && first !== null ? first : /^\d+$/.test(String(first)) ? { port: first, host: typeof list[1] === 'string' ? list[1] : undefined } : { path: first }) as {
      path?: string | null;
      port?: number | string;
      host?: string | null;
      lookup?: net.LookupFunction;
    };
    if (o.path) return connect.apply(this, args);
    const host = o.host || 'localhost';
    const port = Number(o.port);
    if (mayReach(host, port)) return connect.apply(this, args);
    // A client with its own name lookup (webhooks, picture checks): what it answers decides.
    const own = o.lookup;
    if (own && !net.isIP(bare(host)) && (own as unknown) !== dns.lookup) {
      o.lookup = (name, options, done) =>
        own(name, options, (err, address, family) => {
          const all = Array.isArray(address) ? address.map((a) => a.address) : [address];
          const out = err ? undefined : all.find((a) => !mayReach(a, port));
          if (out === undefined) done(err, address, family);
          else done(refuse(`${host}:${port} (${out})`), '', 0);
        });
      return connect.apply(this, args);
    }
    const err = refuse(`${host}:${port}`);
    process.nextTick(() => this.destroy(err));
    return this;
  };

  // Names: `lookup` and every `resolve*`, callback and promise form. A lookup of this machine's own name goes on.
  const guardNames = (target: object, promises: boolean): void => {
    const names = target as Record<string, unknown>;
    for (const key of Object.getOwnPropertyNames(target).filter((k) => /^(lookup|resolve\w*|reverse)$/.test(k))) {
      const real = names[key];
      if (typeof real !== 'function') continue;
      names[key] = function (this: unknown, ...args: unknown[]): unknown {
        const host = String(args[0]);
        if (allowed.has(bare(host)) || isLoopback(host) || (key === 'lookup' && net.isIP(bare(host)))) return Reflect.apply(real, this, args) as unknown;
        const err = refuse(`dns ${host}`);
        if (promises) return Promise.reject(err);
        const done = args.at(-1);
        if (typeof done !== 'function') throw err;
        process.nextTick(() => {
          Reflect.apply(done, undefined, [err]);
        });
        return {};
      };
    }
  };
  guardNames(dns, false);
  guardNames(dns.promises, true);
  guardNames(dns.Resolver.prototype, false);
  guardNames(Object.getPrototypeOf(dns.Resolver.prototype) as object, false);
  guardNames(dns.promises.Resolver.prototype, true);

  const udp = dgram.Socket.prototype as unknown as Record<'send' | 'connect', (this: dgram.Socket, ...args: unknown[]) => unknown>;
  for (const key of ['send', 'connect'] as const) {
    const real = udp[key];
    udp[key] = function (...args) {
      const host = args.slice(key === 'send' ? 1 : 0).find((a) => typeof a === 'string') ?? 'localhost';
      if (allowed.has(bare(host)) || isLoopback(host)) return real.apply(this, args);
      throw refuse(`udp ${host}`);
    };
  }

  // impit is Rust and opens its own sockets: its class is wrapped the moment the library is loaded.
  const native = process as unknown as { dlopen: (module: { exports: unknown }, ...rest: unknown[]) => void };
  const dlopen = native.dlopen.bind(process);
  native.dlopen = ((module: { exports: { Impit?: { prototype: { fetch: (url: unknown, ...rest: unknown[]) => Promise<unknown> } } } }, ...rest: unknown[]) => {
    dlopen(module, ...rest);
    const client = module.exports.Impit?.prototype;
    if (!client) return;
    const real = client.fetch;
    // Every address, loopback too: its proxy is not visible here.
    client.fetch = function (url, ...more) {
      return allowed.size > 0 ? real.call(this, url, ...more) : Promise.reject(refuse(`impit ${String(url)}`));
    };
  }) as typeof native.dlopen;

  // Programs: what they do inside is the kernel wall's; one that is only there for the network is not started.
  const refuseProgram = (file: string, env: Readonly<Record<string, string | undefined>> | undefined): void => {
    if (!NETWORK_PROGRAMS.test(path.basename(file))) return;
    const found = file.includes('/') ? file : ((env ?? process.env).PATH ?? '').split(':').map((d) => path.join(d, file)).find((f) => existsSync(f));
    if (found !== undefined && (SYSTEM_FOLDERS.test(found) || /chrom/.test(found))) throw refuse(`program ${file}`);
  };
  const child = childProcess.ChildProcess.prototype as unknown as { spawn: (this: unknown, o: { file: string; envPairs?: string[] }) => unknown };
  const spawn = child.spawn;
  child.spawn = function (o) {
    refuseProgram(o.file, Object.fromEntries((o.envPairs ?? []).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])));
    return spawn.call(this, o);
  };
  const sync = childProcess as unknown as Record<'spawnSync' | 'execFileSync', (file: string, ...rest: unknown[]) => unknown>;
  for (const key of ['spawnSync', 'execFileSync'] as const) {
    const real = sync[key];
    sync[key] = (file, ...rest) => {
      const o = rest.find((r) => typeof r === 'object' && r !== null && !Array.isArray(r)) as { env?: NodeJS.ProcessEnv } | undefined;
      refuseProgram(file, o?.env);
      return real(file, ...rest);
    };
  }
  syncBuiltinESMExports();
}

if (globalThis.testNetworkGuard === undefined) {
  globalThis.testNetworkGuard = { tries: [], runner: false, where: () => process.env[RUNNING_ENV] ?? 'no test running' };
  install(globalThis.testNetworkGuard);
}

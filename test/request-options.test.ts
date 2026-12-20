import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { REQUEST_OPTION_KEYS, isRequestOptions, splitParamsOrOptions } from '../src/core/request-options.js';
import { SportsAPI, type FetchFn, type RequestOptions, type TrackingApi, type TrackingTimelineResponse } from '../src/index.js';

const root = path.resolve(import.meta.dirname, '..');

/** A client whose fetch records each call and answers an empty page. */
function recordingClient(): { client: SportsAPI; seen: { url: string; headers: Headers }[] } {
  const seen: { url: string; headers: Headers }[] = [];
  const fetch: FetchFn = (url, init) => {
    seen.push({ url, headers: new Headers(init.headers) });
    return Promise.resolve(new Response(JSON.stringify({ data: [], meta: {} }), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  return { client: new SportsAPI({ apiKey: 'k', baseUrl: 'https://example.test', fetch }), seen };
}

describe('request options', () => {
  it('lists every RequestOptions key', () => {
    expectTypeOf<(typeof REQUEST_OPTION_KEYS)[number]>().toEqualTypeOf<keyof RequestOptions>();
  });

  it('tells options from params by their keys', () => {
    expect(isRequestOptions({ timeout: 1, headers: {} })).toBe(true);
    // Any option key makes options (no params object has one): a typo beside a real option stays out of the query.
    expect(isRequestOptions({ timeout: 1, retries: 1 })).toBe(true);
    expect(isRequestOptions({ types: 'goal' })).toBe(false);
    expect(isRequestOptions({})).toBe(false);
    expect(isRequestOptions(undefined)).toBe(false);
    expect(splitParamsOrOptions({ maxRetries: 0 }, undefined)).toEqual({ params: undefined, options: { maxRetries: 0 } });
    // With a third argument the second is params whatever it holds.
    expect(splitParamsOrOptions({ maxRetries: 0 }, { timeout: 1 })).toEqual({ params: { maxRetries: 0 }, options: { timeout: 1 } });
  });
});

// tracking.timeline was published as (id, options?) and gained its first query parameter, `types`.
describe('a published call form survives a first optional parameter', () => {
  const kept = (JSON.parse(readFileSync(path.join(root, 'paramless-operations.json'), 'utf8')) as { operations: string[] }).operations;

  it('records tracking.timeline as published without params', () => {
    expect(kept).toContain('tracking.timeline');
  });

  it('type-checks the old form and the new one', () => {
    expectTypeOf<TrackingApi['timeline']>().toBeCallableWith(1);
    expectTypeOf<TrackingApi['timeline']>().toBeCallableWith(1, { timeout: 5_000 });
    expectTypeOf<TrackingApi['timeline']>().toBeCallableWith(1, { types: 'matchSituation' });
    expectTypeOf<TrackingApi['timeline']>().toBeCallableWith(1, { types: 'matchSituation' }, { timeout: 5_000 });
    expectTypeOf<TrackingApi['timeline']>().returns.resolves.toEqualTypeOf<TrackingTimelineResponse>();
  });

  it('sends the old form options as options, never as query', async () => {
    const { client, seen } = recordingClient();
    const controller = new AbortController();
    await client.tracking.timeline(7, { timeout: 5_000, signal: controller.signal, headers: { 'x-trace': 'a' } });
    expect(seen[0]?.url).toBe('https://example.test/v2/fixtures/7/tracking/timeline');
    expect(seen[0]?.headers.get('x-trace')).toBe('a');
  });

  it('sends the new form params as query and its options as options', async () => {
    const { client, seen } = recordingClient();
    await client.tracking.timeline(7, { types: 'matchSituation,possession' }, { headers: { 'x-trace': 'b' } });
    await client.tracking.timeline(7, { types: 'goal' });
    expect(seen[0]?.url).toBe('https://example.test/v2/fixtures/7/tracking/timeline?types=matchSituation%2Cpossession');
    expect(seen[0]?.headers.get('x-trace')).toBe('b');
    expect(seen[1]?.url).toBe('https://example.test/v2/fixtures/7/tracking/timeline?types=goal');
  });
});

type Spec = { paths: Record<string, Record<string, { parameters?: { name: string; in: string; schema: object }[] } | undefined>> };
const TIMELINE = '/v2/fixtures/{id}/tracking/timeline';

/** The generator in a scratch copy of the SDK (script, lock, the given spec); `run` generates there. */
function scratchGenerator(dir: string): { writeSpec: (spec: Spec) => void; run: (...args: string[]) => void; read: (f: string) => string } {
  for (const f of ['scripts/generate.ts', 'src/core/request-options.ts', 'paramless-operations.json']) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    copyFileSync(path.join(root, f), path.join(dir, f));
  }
  return {
    writeSpec: (spec) => writeFileSync(path.join(dir, 'openapi.json'), JSON.stringify(spec)),
    run: (...args) => void execFileSync(process.execPath, [path.join(dir, 'scripts/generate.ts'), ...args], { cwd: dir, stdio: 'pipe' }),
    read: (f) => readFileSync(path.join(dir, f), 'utf8'),
  };
}
const currentSpec = (): Spec => JSON.parse(readFileSync(path.join(root, 'openapi.json'), 'utf8')) as Spec;

describe('the generator', () => {
  it('refuses a parameter named like a request option, saying how to resolve it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-js-gen-'));
    try {
      const gen = scratchGenerator(dir);
      const spec = currentSpec();
      spec.paths[TIMELINE]?.get?.parameters?.push({ name: 'timeout', in: 'query', schema: { type: 'integer' } });
      gen.writeSpec(spec);
      expect(() => gen.run('--check')).toThrow(/tracking\.timeline: parameter timeout is named like a request option[\s\S]*Rename it in the API/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never drops a lock entry: an operation removed and brought back keeps its published call form', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-js-gen-'));
    try {
      const gen = scratchGenerator(dir);
      const removed = currentSpec();
      delete removed.paths[TIMELINE];
      gen.writeSpec(removed);
      gen.run();
      expect((JSON.parse(gen.read('paramless-operations.json')) as { operations: string[] }).operations).toContain('tracking.timeline');
      gen.writeSpec(currentSpec());
      gen.run();
      expect(gen.read('src/generated/tracking.ts')).toContain('timeline(id: number, options?: RequestOptions): Promise<TrackingTimelineResponse>;');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

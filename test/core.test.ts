import { describe, expect, it, vi } from 'vitest';
import {
  AuthenticationError,
  ConnectionError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  ServerError,
  SportsAPI,
  SportsAPIError,
  TimeoutError,
  UnavailableError,
  VERSION,
  rateLimitOf,
  type FetchFn,
} from '../src/index.js';

interface Seen {
  url: string;
  init: RequestInit;
}

function fakeFetch(answers: (Response | Error)[]): { fetch: FetchFn; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchFn = (url, init) => {
    seen.push({ url, init });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { fetch, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const ok = (data: unknown, meta: unknown = {}) => json(200, { data, meta });
const apiError = (status: number, code: string, headers: Record<string, string> = {}) => json(status, { error: { code, message: `${code} message` } }, headers);

describe('requests', () => {
  it('sends the key as a Bearer token, the user agent, path and query parameters', async () => {
    const { fetch, seen } = fakeFetch([ok([{ id: 1 }], { count: 1 })]);
    const client = new SportsAPI({ apiKey: 'sk_test_1', baseUrl: 'https://example.test/', fetch });
    const res = await client.leagues.standings(17, { season: 61627, type: 'home' });
    expect(res).toEqual({ data: [{ id: 1 }], meta: { count: 1 } });
    expect(seen[0]!.url).toBe('https://example.test/v2/leagues/17/standings?season=61627&type=home');
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk_test_1');
    expect(headers['user-agent']).toBe(`sportsapi-js/${VERSION}`);
    expect(seen[0]!.init.method).toBe('GET');
  });

  it('fills every path parameter in order and leaves out undefined query values', async () => {
    const { fetch, seen } = fakeFetch([ok({ points: [] })]);
    const client = new SportsAPI({ apiKey: 'k', fetch });
    await client.fixtures.heatmap(5, 77);
    expect(seen[0]!.url).toBe('https://api.sportsapi.app/v2/fixtures/5/heatmap/77');
  });

  it('sends a POST body as JSON', async () => {
    const { fetch, seen } = fakeFetch([json(202, { data: { id: 3, status: 'pending' }, meta: {} })]);
    const client = new SportsAPI({ apiKey: 'k', fetch });
    const res = await client.exports.create({ league: 17, season: 61627, format: 'csv' });
    expect(res.data.id).toBe(3);
    expect(seen[0]!.init.method).toBe('POST');
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({ league: 17, season: 61627, format: 'csv' });
    expect((seen[0]!.init.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('reads the key from SPORTSAPI_API_KEY and refuses to start without one', () => {
    vi.stubEnv('SPORTSAPI_API_KEY', '');
    expect(() => new SportsAPI({ fetch: fakeFetch([]).fetch })).toThrow(/No API key/);
    vi.stubEnv('SPORTSAPI_API_KEY', 'sk_env');
    expect(() => new SportsAPI({ fetch: fakeFetch([]).fetch })).not.toThrow();
    vi.unstubAllEnvs();
  });
});

describe('errors', () => {
  it.each([
    [401, 'unauthorized', AuthenticationError],
    [402, 'free_trial_ended', PaymentRequiredError],
    [403, 'endpoint_not_in_plan', PermissionDeniedError],
    [403, 'history_not_in_plan', PermissionDeniedError],
    [404, 'not_found', NotFoundError],
    [404, 'no_data', NotFoundError],
    [429, 'quota_exceeded', RateLimitError],
    [500, 'internal_error', ServerError],
  ] as const)('%i %s → %s', async (status, code, Kind) => {
    const client = new SportsAPI({ apiKey: 'k', fetch: fakeFetch([apiError(status, code)]).fetch });
    const err = await client.fixtures.get(1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Kind);
    expect(err).toBeInstanceOf(SportsAPIError);
    expect(err).toMatchObject({ status, code });
  });

  it('fails a 401, 402, 403, 404 and 500 at once, without a retry', async () => {
    for (const [status, code] of [[401, 'unauthorized'], [402, 'free_trial_ended'], [403, 'endpoint_not_in_plan'], [404, 'not_found'], [500, 'internal_error']] as const) {
      const { fetch, seen } = fakeFetch([apiError(status, code), ok([])]);
      await expect(new SportsAPI({ apiKey: 'k', fetch }).sports.list()).rejects.toMatchObject({ status, code });
      expect(seen, `${status}`).toHaveLength(1);
    }
  });

  it('reads the RateLimit headers onto the error and hands every answer to onResponse', async () => {
    const headers = { 'retry-after': '3600', 'ratelimit-limit': '500', 'ratelimit-remaining': '0', 'ratelimit-reset': '3600' };
    const answers: number[] = [];
    const client = new SportsAPI({ apiKey: 'k', fetch: fakeFetch([apiError(429, 'quota_exceeded', headers)]).fetch, onResponse: (r) => answers.push(r.status) });
    const err = (await client.sports.list().catch((e: unknown) => e)) as RateLimitError;
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(3600);
    expect(err.rateLimit).toEqual({ limit: 500, remaining: 0, reset: 3600 });
    expect(answers).toEqual([429]);
    expect(rateLimitOf(new Headers())).toBeUndefined();
  });

  it('exposes error.upgradeUrl on a 402 free_trial_ended', async () => {
    const body = { error: { code: 'free_trial_ended', message: 'Your Free trial ended.', upgradeUrl: 'https://sportsapi.app/pricing' } };
    const client = new SportsAPI({ apiKey: 'k', fetch: fakeFetch([json(402, body)]).fetch });
    const err = (await client.sports.list().catch((e: unknown) => e)) as PaymentRequiredError;
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(err.upgradeUrl).toBe('https://sportsapi.app/pricing');
  });

  it('keeps the quota of the last answer in lastRateLimit', async () => {
    const client = new SportsAPI({ apiKey: 'k', fetch: fakeFetch([json(200, { data: [], meta: {} }, { 'ratelimit-limit': '1000', 'ratelimit-remaining': '998', 'ratelimit-reset': '60' })]).fetch });
    expect(client.lastRateLimit).toBeUndefined();
    await client.sports.list();
    expect(client.lastRateLimit).toEqual({ limit: 1000, remaining: 998, reset: 60 });
  });

  it('keeps a non-JSON body as text', async () => {
    const client = new SportsAPI({ apiKey: 'k', fetch: fakeFetch([new Response('<html>bad gateway</html>', { status: 502 })]).fetch, maxRetries: 0 });
    const err = (await client.sports.list().catch((e: unknown) => e)) as SportsAPIError;
    expect(err.status).toBe(502);
    expect(err.body).toBe('<html>bad gateway</html>');
  });
});

describe('retries', () => {
  it('waits Retry-After on a 503 and a 429 rate_limited, then succeeds', async () => {
    const { fetch, seen } = fakeFetch([apiError(503, 'upstream_unavailable', { 'retry-after': '0' }), apiError(429, 'rate_limited', { 'retry-after': '0' }), ok([])]);
    const client = new SportsAPI({ apiKey: 'k', fetch });
    await expect(client.sports.list()).resolves.toEqual({ data: [], meta: {} });
    expect(seen).toHaveLength(3);
  });

  it('gives up after maxRetries', async () => {
    const { fetch, seen } = fakeFetch([apiError(503, 'x', { 'retry-after': '0' }), apiError(503, 'x', { 'retry-after': '0' })]);
    const client = new SportsAPI({ apiKey: 'k', fetch, maxRetries: 1 });
    await expect(client.sports.list()).rejects.toBeInstanceOf(UnavailableError);
    expect(seen).toHaveLength(2);
  });

  it('reads a Retry-After given as an HTTP date', async () => {
    const at = new Date(Date.now() + 120_000).toUTCString();
    const { fetch, seen } = fakeFetch([apiError(503, 'upstream_unavailable', { 'retry-after': at })]);
    const err = (await new SportsAPI({ apiKey: 'k', fetch }).sports.list().catch((e: unknown) => e)) as SportsAPIError;
    expect(err.retryAfter).toBeGreaterThan(100);
    expect(err.retryAfter).toBeLessThanOrEqual(120);
    expect(seen).toHaveLength(1); // over 60 s: failed at once
  });

  it('retries only the 429 rate_limited, never another 429 code', async () => {
    for (const code of ['export_limit', 'something_new']) {
      const { fetch, seen } = fakeFetch([apiError(429, code, { 'retry-after': '0' }), ok([])]);
      await expect(new SportsAPI({ apiKey: 'k', fetch }).sports.list()).rejects.toBeInstanceOf(RateLimitError);
      expect(seen, code).toHaveLength(1);
    }
  });

  it('never retries quota_exceeded, nor a Retry-After over 60 s', async () => {
    const quota = fakeFetch([apiError(429, 'quota_exceeded', { 'retry-after': '1' })]);
    await expect(new SportsAPI({ apiKey: 'k', fetch: quota.fetch }).sports.list()).rejects.toBeInstanceOf(RateLimitError);
    expect(quota.seen).toHaveLength(1);
    const long = fakeFetch([apiError(503, 'upstream_unavailable', { 'retry-after': '120' })]);
    const err = (await new SportsAPI({ apiKey: 'k', fetch: long.fetch }).sports.list().catch((e: unknown) => e)) as SportsAPIError;
    expect(err.retryAfter).toBe(120);
    expect(long.seen).toHaveLength(1);
  });

  it('retries a connection error on a GET but never on a POST', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const get = fakeFetch([new TypeError('fetch failed'), ok([])]);
      const p = new SportsAPI({ apiKey: 'k', fetch: get.fetch }).sports.list();
      await vi.runAllTimersAsync();
      await expect(p).resolves.toEqual({ data: [], meta: {} });
      const post = fakeFetch([new TypeError('fetch failed'), ok({})]);
      await expect(new SportsAPI({ apiKey: 'k', fetch: post.fetch }).exports.create({ league: 1, season: 2 })).rejects.toBeInstanceOf(ConnectionError);
      expect(post.seen).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('timeouts and abort', () => {
  /** A fetch that answers only when its signal aborts, as a hung server would. */
  const hangingFetch = (): { fetch: FetchFn; calls: () => number } => {
    let n = 0;
    const fetch: FetchFn = (_url, init) => {
      n++;
      return new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    };
    return { fetch, calls: () => n };
  };

  it('times out each attempt, retries a GET, then throws TimeoutError', async () => {
    const { fetch, calls } = hangingFetch();
    const err = await new SportsAPI({ apiKey: 'k', fetch, timeout: 20, maxRetries: 1 }).sports.list().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(calls()).toBe(2);
  });

  it('never retries a POST that timed out', async () => {
    const { fetch, calls } = hangingFetch();
    await expect(new SportsAPI({ apiKey: 'k', fetch, timeout: 20 }).exports.create({ league: 1, season: 2 })).rejects.toBeInstanceOf(TimeoutError);
    expect(calls()).toBe(1);
  });

  it('stops on the caller’s signal, during a call or before it starts', async () => {
    const { fetch, calls } = hangingFetch();
    const client = new SportsAPI({ apiKey: 'k', fetch });
    const controller = new AbortController();
    const p = client.sports.list({ signal: controller.signal });
    controller.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    await expect(client.sports.list({ signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(calls()).toBe(1);
  });

  it('stops waiting out a Retry-After when the signal aborts', async () => {
    const { fetch, seen } = fakeFetch([apiError(503, 'upstream_unavailable', { 'retry-after': '30' }), ok([])]);
    const controller = new AbortController();
    const p = new SportsAPI({ apiKey: 'k', fetch }).sports.list({ signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(seen).toHaveLength(1);
  });
});

describe('paging', () => {
  it('walks pages until hasNextPage is false', async () => {
    const { fetch, seen } = fakeFetch([ok([1], { page: 2, hasNextPage: true }), ok([2], { page: 3, hasNextPage: false })]);
    const client = new SportsAPI({ apiKey: 'k', fetch });
    const pages = [];
    for await (const page of client.teams.fixturesPages(42, { type: 'recent', page: 2 })) pages.push(page.data);
    expect(pages).toEqual([[1], [2]]);
    expect(seen.map((s) => new URL(s.url).searchParams.get('page'))).toEqual(['2', '3']);
  });

  it('follows meta.nextCursor instead of a page offset when the server gives one (fixtures.list, 2026-11-23)', async () => {
    const { fetch, seen } = fakeFetch([ok([1], { page: 0, hasNextPage: true, nextCursor: 'c1' }), ok([2], { page: 1, hasNextPage: false, nextCursor: null })]);
    const pages = [];
    for await (const page of new SportsAPI({ apiKey: 'k', fetch }).fixtures.listPages({ date: '2026-11-22', sport: 'football' })) pages.push(page.data);
    expect(pages).toEqual([[1], [2]]);
    const params = seen.map((s) => new URL(s.url).searchParams);
    expect([params[0]?.get('page'), params[1]?.get('page'), params[1]?.get('cursor')]).toEqual(['0', null, 'c1']);
  });

  it('resumes from a cursor the caller holds, without a page offset', async () => {
    const { fetch, seen } = fakeFetch([ok([3], { hasNextPage: true, nextCursor: 'c3' }), ok([4], { hasNextPage: false, nextCursor: null })]);
    const pages = [];
    for await (const page of new SportsAPI({ apiKey: 'k', fetch }).fixtures.listPages({ date: '2026-11-22', cursor: 'c2' })) pages.push(page.data);
    expect(pages).toEqual([[3], [4]]);
    const params = seen.map((s) => new URL(s.url).searchParams);
    expect(params.map((q) => [q.get('page'), q.get('cursor')])).toEqual([[null, 'c2'], [null, 'c3']]);
  });

  it('stops at maxPages', async () => {
    const { fetch, seen } = fakeFetch([ok([1], { hasNextPage: true }), ok([2], { hasNextPage: true })]);
    const pages = [];
    for await (const page of new SportsAPI({ apiKey: 'k', fetch }).players.fixturesPages(7, {}, { maxPages: 1 })) pages.push(page);
    expect(pages).toHaveLength(1);
    expect(seen).toHaveLength(1);
  });
});

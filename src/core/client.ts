import { ConnectionError, SportsAPIError, TimeoutError, errorFromResponse, type RateLimitInfo } from './errors.js';
import { VERSION } from '../version.js';

/** The `fetch` the client calls; defaults to the runtime's global `fetch`. */
export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** Your API key. Defaults to the `SPORTSAPI_API_KEY` environment variable where there is one. */
  apiKey?: string;
  /** Defaults to `SPORTSAPI_BASE_URL`, else `https://api.sportsapi.app`. */
  baseUrl?: string;
  /** Time for one attempt in milliseconds. Defaults to 30 000. */
  timeout?: number;
  /** How often a 429 `rate_limited`, a 503 or (on a GET) a connection failure or timeout is retried. Defaults to 2. */
  maxRetries?: number;
  /** A custom `fetch` (a proxy agent, a test double). */
  fetch?: FetchFn;
  /** The WebSocket constructor for `stream()`; defaults to the runtime's global `WebSocket` (Node ≥ 22, browsers, Deno, Bun). */
  WebSocket?: WebSocketConstructor;
  /** Headers sent with every request. */
  defaultHeaders?: Record<string, string>;
  /**
   * Called with every HTTP answer (each attempt, errors included), its body already read: for logging, or for the
   * quota left (`rateLimitOf(response.headers)`).
   */
  onResponse?: (response: Response) => void;
}

/** The subset of the WHATWG WebSocket the stream uses. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WebSocketConstructor = new (url: string) => WebSocketLike;

/** Per-call overrides, the last argument of every method. */
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  headers?: Record<string, string>;
}

/** Every successful answer: `{ data, meta }`. */
export interface ApiResponse<D, M = Record<string, unknown>> {
  data: D;
  meta: M;
}

export const DEFAULT_BASE_URL = 'https://api.sportsapi.app';
/** A `Retry-After` longer than this fails at once instead of being waited out. */
const MAX_RETRY_WAIT_MS = 60_000;

export type Method = 'GET' | 'POST';

/** One call as the generated methods describe it. */
export interface Call {
  method: Method;
  /** The path template, `/v2/fixtures/{id}`. */
  path: string;
  pathParams?: Record<string, string | number>;
  query?: object;
  body?: object;
}

function readEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const value = proc?.env?.[name];
  return value === undefined || value === '' ? undefined : value;
}

const scalar = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v));

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** The quota headers of an answer (`RateLimit-Limit / -Remaining / -Reset`), or undefined when it has none. */
export function rateLimitOf(headers: Headers): RateLimitInfo | undefined {
  const limit = Number(headers.get('ratelimit-limit') ?? Number.NaN);
  const remaining = Number(headers.get('ratelimit-remaining') ?? Number.NaN);
  const reset = Number(headers.get('ratelimit-reset') ?? Number.NaN);
  return Number.isFinite(limit) && Number.isFinite(remaining) && Number.isFinite(reset) ? { limit, remaining, reset } : undefined;
}

const aborted = (cause?: unknown): SportsAPIError => new SportsAPIError('The call was aborted.', { code: 'aborted', cause });

function retryAfterSeconds(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000);
}

/** 0.5 s · 2ⁿ with ±25 % jitter. */
export function backoffMs(attempt: number): number {
  return 500 * 2 ** attempt * (0.75 + Math.random() * 0.5);
}

/**
 * The hand-written core: authentication, the request loop with retries, error mapping and
 * paging. The generated `SportsAPI` class extends it with one namespace per tag.
 */
export class CoreClient {
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly #apiKey: string;
  readonly #fetch: FetchFn;
  readonly #defaultHeaders: Record<string, string>;
  readonly #onResponse: ((response: Response) => void) | undefined;
  #lastRateLimit: RateLimitInfo | undefined;
  /** @internal The stream's WebSocket constructor. */
  readonly webSocket: WebSocketConstructor | undefined;

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey ?? readEnv('SPORTSAPI_API_KEY');
    if (apiKey === undefined || apiKey === '') {
      throw new SportsAPIError('No API key: pass `apiKey` or set the SPORTSAPI_API_KEY environment variable.', {
        code: 'missing_api_key',
      });
    }
    // Wrapped, not stored bare: browsers and Workers throw "Illegal invocation" when the native
    // fetch is called with another object as `this`.
    const fetchFn: FetchFn | undefined =
      options.fetch ?? (typeof globalThis.fetch === 'function' ? (input, init) => globalThis.fetch(input, init) : undefined);
    if (fetchFn === undefined) throw new SportsAPIError('No global fetch in this runtime: pass `fetch` in the options.', { code: 'missing_fetch' });
    this.#apiKey = apiKey;
    this.#fetch = fetchFn;
    this.baseUrl = (options.baseUrl ?? readEnv('SPORTSAPI_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeout = options.timeout ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.#defaultHeaders = options.defaultHeaders ?? {};
    this.#onResponse = options.onResponse;
    this.webSocket = options.WebSocket ?? (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket;
  }

  /** The quota as the last answer that carried the `RateLimit-*` headers reported it; undefined before one. */
  get lastRateLimit(): RateLimitInfo | undefined {
    return this.#lastRateLimit;
  }

  /** The URL of a call: path parameters filled in, query parameters appended (undefined / null left out). */
  buildUrl(call: Call): string {
    const path = call.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = call.pathParams?.[name];
      if (value === undefined) throw new SportsAPIError(`Missing path parameter ${name}.`, { code: 'bad_request' });
      return encodeURIComponent(String(value));
    });
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(call.query ?? {}) as [string, unknown][]) {
      if (value === undefined || value === null) continue;
      query.append(key, Array.isArray(value) ? value.map(scalar).join(',') : scalar(value));
    }
    const qs = query.toString();
    return `${this.baseUrl}${path}${qs === '' ? '' : `?${qs}`}`;
  }

  /** Sends one call and returns its `{ data, meta }`. Used by the generated methods. */
  async request<T>(call: Call, options?: RequestOptions): Promise<T> {
    const url = this.buildUrl(call);
    const maxRetries = options?.maxRetries ?? this.maxRetries;
    const timeout = options?.timeout ?? this.timeout;
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...this.#defaultHeaders,
      ...options?.headers,
      authorization: `Bearer ${this.#apiKey}`,
    };
    if (call.body !== undefined) headers['content-type'] = 'application/json';
    // Browsers refuse to set User-Agent; elsewhere it tells the server which client called.
    if (typeof (globalThis as { window?: unknown }).window === 'undefined') headers['user-agent'] = `sportsapi-js/${VERSION}`;

    for (let attempt = 0; ; attempt++) {
      // A signal aborted before the attempt never fires its `abort` event again: refuse here.
      if (options?.signal?.aborted) throw aborted();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout);
      const onAbort = () => controller.abort();
      options?.signal?.addEventListener('abort', onAbort, { once: true });
      let failure: SportsAPIError;
      let waitMs: number | undefined;
      try {
        const res = await this.#fetch(url, {
          method: call.method,
          headers,
          body: call.body === undefined ? undefined : JSON.stringify(call.body),
          signal: controller.signal,
        });
        const text = await res.text();
        let body: unknown = text;
        try {
          body = text === '' ? null : JSON.parse(text);
        } catch {
          // Not JSON (a proxy's HTML page): keep the text for the error.
          body = text;
        }
        this.#lastRateLimit = rateLimitOf(res.headers) ?? this.#lastRateLimit;
        this.#onResponse?.(res);
        if (res.ok) return body as T;
        const retryAfter = retryAfterSeconds(res.headers);
        failure = errorFromResponse(res.status, body, retryAfter, rateLimitOf(res.headers));
        // Only a passing condition is waited out: 503, and the per-minute rate (not a quota, which lasts the period).
        const retryable = res.status === 503 || (res.status === 429 && failure.code === 'rate_limited');
        if (!retryable) throw failure;
        waitMs = retryAfter === undefined ? backoffMs(attempt) : retryAfter * 1000;
        if (waitMs > MAX_RETRY_WAIT_MS) throw failure;
      } catch (e) {
        if (e instanceof SportsAPIError) throw e;
        if (options?.signal?.aborted) throw aborted(e);
        failure = timedOut
          ? new TimeoutError(`No answer within ${timeout} ms.`, { code: 'timeout', cause: e })
          : new ConnectionError(`Could not reach ${this.baseUrl}: ${e instanceof Error ? e.message : String(e)}`, { code: 'connection_error', cause: e });
        // A POST may have been processed before the connection broke: never sent twice.
        if (call.method !== 'GET') throw failure;
        waitMs = backoffMs(attempt);
      } finally {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onAbort);
      }
      if (attempt >= maxRetries) throw failure;
      await sleep(waitMs, options?.signal);
    }
  }

  /**
   * Walks a paged operation (a `page` parameter and `meta.hasNextPage`) from `query.page` (default
   * 0), yielding each page's `{ data, meta }`. Used by the generated `…Pages` methods. When a page's meta carries a
   * `nextCursor` (fixtures.list, 2026-11-23), the next page is read with that cursor instead of a page offset: it pins
   * what was served, so a list changing between reads repeats or skips nothing.
   */
  async *paginate<T extends ApiResponse<unknown, { hasNextPage?: boolean; nextCursor?: string | null }>>(
    call: Call,
    pageOptions: PageOptions = {},
    options?: RequestOptions,
  ): AsyncGenerator<T, void, undefined> {
    const start = call.query as { page?: number; cursor?: string } | undefined;
    const first = Number(start?.page ?? 0);
    // A walk resumed from a cursor the caller holds goes on by cursor from the first page.
    let cursor: string | null = typeof start?.cursor === 'string' && start.cursor !== '' ? start.cursor : null;
    for (let i = 0; pageOptions.maxPages === undefined || i < pageOptions.maxPages; i++) {
      const query: Record<string, unknown> = { ...call.query };
      if (cursor === null) {
        delete query.cursor;
        query.page = first + i;
      }
      else {
        delete query.page;
        query.cursor = cursor;
      }
      const page: T = await this.request<T>({ ...call, query }, options);
      yield page;
      if (page.meta.hasNextPage !== true) return;
      cursor = typeof page.meta.nextCursor === 'string' ? page.meta.nextCursor : null;
    }
  }
}

export interface PageOptions {
  /** Stop after this many pages. */
  maxPages?: number;
}

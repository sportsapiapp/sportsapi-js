// Per-call options, and telling them from an operation's params at run time. No imports: `scripts/generate.ts` reads
// REQUEST_OPTION_KEYS from here (Node type stripping) to refuse a parameter that would shadow an option.

/** Per-call overrides, the last argument of every method. */
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  headers?: Record<string, string>;
}

/** Every key of `RequestOptions` (`test/request-options.test.ts` holds the two equal). */
export const REQUEST_OPTION_KEYS = ['signal', 'timeout', 'maxRetries', 'headers'] as const satisfies readonly (keyof RequestOptions)[];

const OPTION_KEYS: ReadonlySet<string> = new Set(REQUEST_OPTION_KEYS);

/**
 * A plain object with at least one request-option key. No params object has one (the generator refuses such a
 * parameter), so an options object with a typo beside a real option (`{ timeout: 5000, retries: 1 }`) is still options.
 */
export function isRequestOptions(value: unknown): value is RequestOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.keys(value).some((k) => OPTION_KEYS.has(k));
}

/**
 * The params and options of a method that was published as `(…path, options?)` and later gained optional params, so
 * it takes `(…path, options?)` and `(…path, params?, options?)`: a second argument holding any option name (the
 * generator refuses a parameter named like an option) is the options of the old call form, never sent as query.
 */
export function splitParamsOrOptions(
  paramsOrOptions: object | undefined,
  options: RequestOptions | undefined,
): { params: object | undefined; options: RequestOptions | undefined } {
  if (options === undefined && isRequestOptions(paramsOrOptions)) return { params: undefined, options: paramsOrOptions };
  return { params: paramsOrOptions, options };
}

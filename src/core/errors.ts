/** The plan's quota as one answer reported it (`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`). */
export interface RateLimitInfo {
  /** Requests the quota period allows. */
  limit: number;
  /** Requests left in the period. */
  remaining: number;
  /** Seconds until the period resets. */
  reset: number;
}

/** Extra facts an error carries; every field is optional. */
export interface ErrorDetails {
  /** HTTP status, absent on connection errors and timeouts. */
  status?: number;
  /** The API's error code (`not_found`, `rate_limited`, `history_not_in_plan`, …). */
  code?: string;
  /** Seconds the API asked us to wait (`Retry-After`). */
  retryAfter?: number;
  /** The WebSocket close code, on an error that ended a stream (`ws_closed`). */
  closeCode?: number;
  /** The quota headers of the answer (`RateLimit-Limit / -Remaining / -Reset`), when it carried them. */
  rateLimit?: RateLimitInfo;
  /** The parsed error body, or the raw text when it was not JSON. */
  body?: unknown;
  cause?: unknown;
}

/** Every error the SDK throws. `status` and `code` say what went wrong. */
export class SportsAPIError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly retryAfter: number | undefined;
  readonly rateLimit: RateLimitInfo | undefined;
  /** The plans page the API links on a 402 `free_trial_ended` and a 429 (`error.upgradeUrl`). */
  readonly upgradeUrl: string | undefined;
  /** The WebSocket close code, on an error that ended a stream (`ws_closed`). */
  readonly closeCode: number | undefined;
  readonly body: unknown;

  constructor(message: string, details: ErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = new.target.name;
    this.status = details.status;
    this.code = details.code;
    this.retryAfter = details.retryAfter;
    this.rateLimit = details.rateLimit;
    this.closeCode = details.closeCode;
    const extra = (details.body as { error?: { upgradeUrl?: unknown } } | null | undefined)?.error;
    this.upgradeUrl = typeof extra?.upgradeUrl === 'string' ? extra.upgradeUrl : undefined;
    this.body = details.body;
  }
}

/** 400: a parameter is missing or invalid (`bad_request`). */
export class BadRequestError extends SportsAPIError {}
/** 401: the API key is missing or invalid (`unauthorized`). */
export class AuthenticationError extends SportsAPIError {}
/** 402: the account's Free trial ended (`free_trial_ended`); every call fails until a plan is bought (`upgradeUrl`). */
export class PaymentRequiredError extends SportsAPIError {}
/** 403: not in your plan (`endpoint_not_in_plan`, `history_not_in_plan`, `ws_not_available`), `ip_not_allowed`, `origin_not_allowed`, `mcp_key` or `account_suspended_multi_account`. */
export class PermissionDeniedError extends SportsAPIError {}
/** 404: no such resource (`not_found`), no data for it (`no_data`) or not for this sport (`not_supported`). */
export class NotFoundError extends SportsAPIError {}
/** 429: the per-minute rate (`rate_limited`), the plan quota (`quota_exceeded`) or the export limit (`export_limit`). */
export class RateLimitError extends SportsAPIError {}
/** 503: the data is temporarily unavailable (`upstream_unavailable`); `retryAfter` says when to try again. */
export class UnavailableError extends SportsAPIError {}
/** Any other 5xx (`internal_error`). */
export class ServerError extends SportsAPIError {}
/** The request never got an answer (DNS, refused, reset). */
export class ConnectionError extends SportsAPIError {}
/** An attempt took longer than the timeout. */
export class TimeoutError extends SportsAPIError {}

const BY_STATUS: Record<number, new (message: string, details: ErrorDetails) => SportsAPIError> = {
  400: BadRequestError,
  401: AuthenticationError,
  402: PaymentRequiredError,
  403: PermissionDeniedError,
  404: NotFoundError,
  429: RateLimitError,
  503: UnavailableError,
};

/** The error for an HTTP answer that is not 2xx; `body` is the parsed JSON or the raw text. */
export function errorFromResponse(status: number, body: unknown, retryAfter: number | undefined, rateLimit?: RateLimitInfo): SportsAPIError {
  const err = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = typeof err?.code === 'string' ? err.code : undefined;
  const message = typeof err?.message === 'string' ? err.message : `HTTP ${status}`;
  const Kind = BY_STATUS[status] ?? (status >= 500 ? ServerError : SportsAPIError);
  return new Kind(code === undefined ? message : `${code}: ${message}`, { status, code, retryAfter, rateLimit, body });
}

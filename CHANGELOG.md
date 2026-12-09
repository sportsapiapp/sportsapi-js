# Changelog

## 1.3.0 — 2026-12-09

Regenerated from the API contract of 2026-12-09.

- New fields: `Incident.key`, `TeamDetail.relatedTeams`, `AgencyDetail.image`.
- Documentation of 1 type or operation updated.

## 1.2.0 — 2026-12-08

Regenerated from the API contract of 2026-12-07.

- New fields: `LiveWireEvent.correction`.
- New types: `InjuryStatus: values questionable`.
- Documentation of 7 types and operations updated.

## 1.1.0 — 2026-12-07

Regenerated from the API contract of 2026-12-07.

- New fields: `OddsChoice.settlement`, `TrackedEvent.violation`.
- New types: `OddsSettlement`, `TennisViolation`.
- Documentation of 48 types and operations updated.

## 1.0.2 — 2026-12-04

- The README is titled with the package's npm name, `@sportsapiapp/sportsapi`, and says that releases carry npm
  provenance. This is the first release published by the release workflow with provenance. No code changes.

## 1.0.1 — 2026-12-04

- Published to npm as `@sportsapiapp/sportsapi` (npm refused the unscoped name `sportsapi`). Install with
  `npm install @sportsapiapp/sportsapi` and import from `'@sportsapiapp/sportsapi'`. No code changes.

## 1.0.0 — 2026-12-04

First release.

- `SportsAPI` client with one typed method per REST operation of the API (contract 2026-12-04), each returning the
  `{ data, meta }` envelope; `…Pages` iterators for paged operations (page numbers, or `meta.nextCursor` where the
  API pages by cursor).
- Errors by status: `BadRequestError`, `AuthenticationError`, `PaymentRequiredError` (with `upgradeUrl`),
  `PermissionDeniedError`, `NotFoundError`, `RateLimitError`, `UnavailableError`, `ServerError`, `ConnectionError`,
  `TimeoutError`; `retryAfter`, `rateLimit` and the raw `body` on each.
- Retries for a 503 and a 429 `rate_limited` (honouring `Retry-After`), and for connection errors and timeouts on
  GET; a timeout per attempt; `AbortSignal` per call; custom `fetch` and `WebSocket`; `onResponse` and
  `lastRateLimit` for the `RateLimit-*` quota headers.
- `client.stream()`: the WebSocket client for protocol 5 — tickets, replay with `lastSeq`, resync on a gap, merged
  state per channel (fixtures, fixture, race, odds, tracking), reconnects with backoff, silent-connection detection,
  `onReconnected` / `on('reconnected')`.

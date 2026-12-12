/** Maps whose `null` values mean "removed upstream": the key is deleted, not set to null. */
const DELETE_ON_NULL = new Set(['periods', 'tieBreaks']);

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Applies a WebSocket delta's `changes` (a partial Fixture in REST names) to the fixture you hold
 * and returns the merged copy; `target` is not modified. Plain objects merge key by key,
 * recursively; arrays and scalars replace; `null` inside a `periods` or `tieBreaks` map deletes
 * that key, `null` anywhere else sets null (`clock: null` = the match finished).
 */
export function mergePatch<T>(target: T, changes: unknown, parentKey?: string): T {
  if (!isPlainObject(changes)) return changes as T;
  const out: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(changes)) {
    if (value === null && parentKey !== undefined && DELETE_ON_NULL.has(parentKey)) {
      delete out[key];
    } else if (isPlainObject(value)) {
      out[key] = mergePatch(out[key], value, key);
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

/** What `mergeOdds` needs of a held Odds and of an `odds` frame (the generated `Odds` / `WsOdds`). */
interface OddsLike<M extends { key: string }> {
  updatedAt: string | null;
  markets: M[];
}

/**
 * Applies an `odds` frame (channel `odds:{id}`) to the Odds you hold and returns the merged copy; `held` is not
 * modified. A market in `frame.markets` replaces the held market with the same `key` (in place) or is appended; a key in
 * `frame.removed` is deleted; `updatedAt` becomes the frame's.
 */
export function mergeOdds<M extends { key: string }, T extends OddsLike<M>>(held: T, frame: { updatedAt: string; markets: M[]; removed: string[] }): T {
  const incoming = new Map(frame.markets.map((m) => [m.key, m]));
  const gone = new Set(frame.removed);
  const markets: M[] = [];
  for (const m of held.markets) {
    if (gone.has(m.key)) continue;
    const next = incoming.get(m.key);
    markets.push(next ?? m);
    incoming.delete(m.key);
  }
  for (const m of incoming.values()) markets.push(m);
  return { ...held, updatedAt: frame.updatedAt, markets };
}

/** What `mergeTracking` needs of a held TrackingSnapshot (the generated `TrackingSnapshot`). */
interface TrackingLike<B, E extends { key: string }, L extends { key: string }> {
  tracking: { final: boolean; complete: boolean } | null;
  ball: B[];
  events: E[];
  /** Absent in a snapshot from a server before 2026-11-13. */
  timeline?: L[];
  /** Ice hockey's newest scout spot set (since 2026-12-12); absent from an older server. */
  spots?: unknown;
  /** Table tennis's newest rally events (since 2026-12-12); absent from an older server. */
  rally?: { key: string }[];
}

/** A `tracking:{id}` frame as `mergeTracking` reads it (the generated `WsBall` / `WsTrackedEvent` / `WsTimelineEvent` /
 * `WsTrackingStatus` / `WsScoutSpots`). */
type TrackingFrame<B, E, L, T extends { spots?: unknown; rally?: { key: string }[] }> =
  | { type: 'ball'; frame: B }
  | { type: 'trackedEvent'; event: E }
  | { type: 'timelineEvent'; op: 'upsert' | 'remove'; key: string; event: L | null }
  | { type: 'trackingStatus'; final: boolean; complete: boolean }
  | { type: 'scoutSpots'; spots: NonNullable<T['spots']> }
  | { type: 'rallyEvent'; op: 'upsert' | 'remove'; key: string; event: NonNullable<T['rally']>[number] | null };

/** `list` with `item` in place of the one with its key, or appended. */
function upsertByKey<T extends { key: string }>(list: readonly T[], item: T): T[] {
  const at = list.findIndex((e) => e.key === item.key);
  const out = [...list];
  if (at >= 0) out[at] = item;
  else out.push(item);
  return out;
}

/**
 * Applies a frame of the `tracking:{id}` channel to the TrackingSnapshot you hold and returns the updated copy; `held` is
 * not modified. `ball` appends its frame to `ball`; `trackedEvent` replaces the held event with the same `key` (in place)
 * or is appended; `timelineEvent` (since 2026-11-13) does the same in `timeline` for `op: 'upsert'` and drops the
 * event with that `key` for `op: 'remove'`; `trackingStatus` sets `tracking.final` / `tracking.complete` (nothing while
 * `tracking` is null); `scoutSpots` (since 2026-12-12, ice hockey) replaces `spots`; `rallyEvent` (since 2026-12-12,
 * table tennis) upserts or drops by key in `rally` like `timelineEvent` (a snapshot without `rally` starts an empty one).
 */
// L (the timeline event) comes last with a default, so `mergeTracking<Ball, Event, Snapshot>` written before 2026-11-13
// still compiles.
export function mergeTracking<
  B,
  E extends { key: string },
  T extends TrackingLike<B, E, L>,
  L extends { key: string } = NonNullable<T['timeline']>[number],
>(held: T, frame: TrackingFrame<NoInfer<B>, E, L, T>): T {
  switch (frame.type) {
    case 'ball':
      return { ...held, ball: [...held.ball, frame.frame] };
    case 'trackedEvent':
      return { ...held, events: upsertByKey(held.events, frame.event) };
    case 'timelineEvent': {
      const timeline = held.timeline ?? [];
      if (frame.op === 'remove') return { ...held, timeline: timeline.filter((e) => e.key !== frame.key) };
      return frame.event === null ? held : { ...held, timeline: upsertByKey(timeline, frame.event) };
    }
    case 'trackingStatus':
      return held.tracking === null ? held : { ...held, tracking: { ...held.tracking, final: frame.final, complete: frame.complete } };
    case 'scoutSpots':
      return { ...held, spots: frame.spots };
    case 'rallyEvent': {
      const rally = held.rally ?? [];
      if (frame.op === 'remove') return { ...held, rally: rally.filter((e) => e.key !== frame.key) };
      return frame.event === null ? held : { ...held, rally: upsertByKey(rally, frame.event) };
    }
  }
}

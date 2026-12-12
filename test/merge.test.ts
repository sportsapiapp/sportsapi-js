import { describe, expect, it } from 'vitest';
import { mergeOdds, mergePatch, mergeTracking } from '../src/index.js';

describe('mergePatch', () => {
  const held = {
    id: 1,
    homeScore: { current: 1, periods: { period1: 1, period2: 0 } },
    clock: { periodStartedAt: '2026-11-02T10:00:00Z', periodOffsetSeconds: 0 },
    tags: ['a'],
  };

  it('merges nested objects key by key without touching the original', () => {
    const merged = mergePatch(held, { homeScore: { current: 2, periods: { period2: 1 } } });
    expect(merged.homeScore).toEqual({ current: 2, periods: { period1: 1, period2: 1 } });
    expect(merged.clock).toBe(held.clock);
    expect(held.homeScore.current).toBe(1);
  });

  it('deletes a periods / tieBreaks key sent as null, sets null elsewhere', () => {
    const merged = mergePatch(held, { homeScore: { periods: { period2: null }, tieBreaks: { period1: null } }, clock: null });
    expect(merged.homeScore.periods).toEqual({ period1: 1 });
    expect(merged.homeScore).toHaveProperty('tieBreaks', {});
    expect(merged.clock).toBeNull();
  });

  it('replaces arrays and creates objects that were missing', () => {
    const merged = mergePatch(held, { tags: ['b'], status: { type: 'finished' } }) as typeof held & { status: unknown };
    expect(merged.tags).toEqual(['b']);
    expect(merged.status).toEqual({ type: 'finished' });
  });
});

describe('mergeOdds', () => {
  it('replaces markets by key in place, appends new ones, deletes removed keys, takes the frame’s time', () => {
    const held = { fixtureId: 1, updatedAt: 't0', markets: [{ key: 'a', v: 1 }, { key: 'b', v: 1 }, { key: 'c', v: 1 }] };
    const merged = mergeOdds(held, { updatedAt: 't1', markets: [{ key: 'b', v: 2 }, { key: 'd', v: 1 }], removed: ['a'] });
    expect(merged).toEqual({ fixtureId: 1, updatedAt: 't1', markets: [{ key: 'b', v: 2 }, { key: 'c', v: 1 }, { key: 'd', v: 1 }] });
    expect(held.markets).toHaveLength(3);
  });
});

describe('mergeTracking', () => {
  const held = {
    fixtureId: 1,
    tracking: { fixtureId: 1, final: false, complete: false },
    ball: [{ at: 't0', x: 1, y: 1 }],
    events: [{ key: 'a', type: 'pass' }, { key: 'b', type: 'shot' }],
  };

  it('appends a ball frame and adds a tracked event by key, without touching the original', () => {
    const withBall = mergeTracking(held, { type: 'ball', frame: { at: 't1', x: 2, y: 2 } });
    expect(withBall.ball.map((f) => f.at)).toEqual(['t0', 't1']);
    const replaced = mergeTracking(withBall, { type: 'trackedEvent', event: { key: 'a', type: 'goal' } });
    const added = mergeTracking(replaced, { type: 'trackedEvent', event: { key: 'c', type: 'corner' } });
    expect(added.events).toEqual([{ key: 'a', type: 'goal' }, { key: 'b', type: 'shot' }, { key: 'c', type: 'corner' }]);
    expect(held.ball).toHaveLength(1);
    expect(held.events[0]!.type).toBe('pass');
  });

  it('applies a status to the summary, and leaves a snapshot without one alone', () => {
    const merged = mergeTracking(held, { type: 'trackingStatus', final: true, complete: true });
    expect(merged.tracking).toEqual({ fixtureId: 1, final: true, complete: true });
    const empty = { ...held, tracking: null };
    expect(mergeTracking(empty, { type: 'trackingStatus', final: true, complete: false })).toBe(empty);
  });

  it('scoutSpots (2026-12-12, ice hockey): replaces the held set', () => {
    const set = { at: '2026-12-11T11:46:26.000Z', spots: [{ x: 85, y: 27, side: 'away' as const }] };
    const withSpots: typeof held & { spots: typeof set | null } = { ...held, spots: null };
    const merged = mergeTracking(withSpots, { type: 'scoutSpots', spots: set });
    expect(merged.spots).toEqual(set);
  });

  it('rallyEvent (2026-12-13, table tennis): upsert by key in place or appended, remove by key; no rally held starts one', () => {
    const bounce = { key: 'r1', at: '2026-12-11T13:57:22.042Z', type: 'bounce' as const };
    const withRally: typeof held & { rally?: { key: string; at: string; type: string }[] } = { ...held };
    const started = mergeTracking(withRally, { type: 'rallyEvent', op: 'upsert', key: 'r1', event: bounce });
    expect(started.rally).toEqual([bounce]);
    const revised = mergeTracking(started, { type: 'rallyEvent', op: 'upsert', key: 'r1', event: { ...bounce, type: 'net' } });
    expect(revised.rally).toEqual([{ ...bounce, type: 'net' }]);
    expect(mergeTracking(revised, { type: 'rallyEvent', op: 'remove', key: 'r1', event: null }).rally).toEqual([]);
  });

  it('timelineEvent (2026-11-13): upsert by key in place or appended, remove by key', () => {
    const withTimeline = { ...held, timeline: [{ key: 't1', type: 'dartThrow' }, { key: 't2', type: 'visit' }] };
    const revised = mergeTracking(withTimeline, { type: 'timelineEvent', op: 'upsert', key: 't1', event: { key: 't1', type: 'checkout' } });
    const added = mergeTracking(revised, { type: 'timelineEvent', op: 'upsert', key: 't3', event: { key: 't3', type: 'legWon' } });
    const removed = mergeTracking(added, { type: 'timelineEvent', op: 'remove', key: 't2', event: null });
    expect(removed.timeline).toEqual([{ key: 't1', type: 'checkout' }, { key: 't3', type: 'legWon' }]);
    expect(withTimeline.timeline[0]!.type).toBe('dartThrow');
    // A snapshot without a timeline (a server before 2026-11-13) starts one.
    const old: typeof held & { timeline?: { key: string; type: string }[] } = held;
    expect(mergeTracking(old, { type: 'timelineEvent', op: 'upsert', key: 'x', event: { key: 'x', type: 'goal' } }).timeline).toEqual([{ key: 'x', type: 'goal' }]);
  });
});

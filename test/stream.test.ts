import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { SportsAPI, SportsAPIError, socketSilent, type FetchFn, type WsFrame } from '../src/index.js';

/** A local server speaking protocol 5 just enough for the client's state machine. */
let wss: WebSocketServer;
let port: number;
let sockets: WebSocket[];
let received: Record<string, unknown>[][];
let tickets: number;
/** The heartbeat the test server's welcome announces (ms). */
let heartbeatMs: number;
/** The protocol the test server's welcome names. */
let protocol: number;

beforeEach(async () => {
  sockets = [];
  received = [];
  tickets = 0;
  heartbeatMs = 30000;
  protocol = 5;
  wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  port = (wss.address() as AddressInfo).port;
  wss.on('connection', (ws) => {
    const i = sockets.push(ws) - 1;
    received[i] = [];
    ws.on('message', (raw) => received[i]!.push(JSON.parse((raw as Buffer).toString('utf8')) as Record<string, unknown>));
    ws.send(JSON.stringify({ type: 'welcome', protocol, heartbeatMs, maxChannels: 50, replay: true }));
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const s of sockets) s.terminate();
  await new Promise<void>((r) => wss.close(() => r()));
});

const ticketFetch = (status = 200, code = 'ws_not_available'): FetchFn => () => {
  tickets++;
  return Promise.resolve(
    status === 200
      ? new Response(JSON.stringify({ data: { ticket: 't', url: `ws://127.0.0.1:${port}/?ticket=t${tickets}`, expiresInSeconds: 30 } }), { status })
      : new Response(JSON.stringify({ error: { code, message: 'no' } }), { status }),
  );
};

const until = async (cond: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const send = (i: number, frame: object) => sockets[i]!.send(JSON.stringify(frame));
const fixture = (id: number, type = 'inprogress', current = 0) => ({ id, sport: 'football', status: { type }, homeScore: { current, periods: {} } });

describe('stream', () => {
  it('subscribes, keeps the list state from snapshot, fixture and delta frames, and drops a finished fixture', async () => {
    const client = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() });
    const stream = client.stream(['livescores']);
    const frames: WsFrame[] = [];
    stream.on('frame', (f) => frames.push(f));
    await until(() => received[0]?.length === 1);
    expect(received[0]![0]).toEqual({ type: 'subscribe', channel: 'livescores' });

    send(0, { type: 'snapshot', channel: 'livescores', seq: 100, ts: 1, data: [fixture(1), fixture(2)] });
    send(0, { type: 'fixture', channel: 'livescores', seq: 101, ts: 1, id: 3, sport: 'football', data: fixture(3) });
    send(0, { type: 'delta', channel: 'livescores', seq: 102, ts: 1, id: 1, sport: 'football', changes: { homeScore: { current: 1, periods: { period1: 1 } } } });
    send(0, { type: 'delta', channel: 'livescores', seq: 103, ts: 1, id: 2, sport: 'football', changes: { status: { type: 'finished' }, clock: null } });
    send(0, { type: 'delta', channel: 'livescores', seq: 104, ts: 1, id: 99, sport: 'football', changes: { homeScore: { current: 5 } } });
    await until(() => frames.length === 6);

    const byId = new Map(stream.fixtures().map((f) => [f.id, f]));
    expect([...byId.keys()].sort()).toEqual([1, 3]);
    expect(byId.get(1)!.homeScore).toEqual({ current: 1, periods: { period1: 1 } });
    expect(stream.seqs.get('livescores')).toBe(104);
    expect(received[0]).toHaveLength(1); // no gap, no resync
    stream.close();
    await stream.done;
  });

  it('drops a fixture the source deleted on its `removed` frame, from a list and from its fixture channel (2026-12-14)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores', 'fixture:2']);
    await until(() => received[0]?.length === 2);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 10, ts: 1, data: [fixture(1), fixture(2)] });
    send(0, { type: 'snapshot', channel: 'fixture:2', seq: 5, ts: 1, data: fixture(2) });
    send(0, { type: 'removed', channel: 'livescores', seq: 11, ts: 1, id: 2, sport: 'football', reason: 'source_removed' });
    send(0, { type: 'removed', channel: 'fixture:2', seq: 6, ts: 1, id: 2, sport: 'football', reason: 'source_removed' });
    await until(() => stream.seqs.get('fixture:2') === 6);
    expect(stream.fixtures('livescores').map((f) => f.id)).toEqual([1]);
    expect(stream.fixture('fixture:2')).toBeNull();
    expect(received[0]).toHaveLength(2); // in sequence: no resync
    stream.close();
  });

  it('rebuilds a removed fixture on its `restored` frame: a fixture channel resyncs, a list waits for its fixture frame (2026-12-16)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores', 'fixture:2']);
    await until(() => received[0]?.length === 2);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 10, ts: 1, data: [fixture(1), fixture(2)] });
    send(0, { type: 'snapshot', channel: 'fixture:2', seq: 5, ts: 1, data: fixture(2) });
    send(0, { type: 'removed', channel: 'livescores', seq: 11, ts: 1, id: 2, sport: 'football', reason: 'source_removed' });
    send(0, { type: 'removed', channel: 'fixture:2', seq: 6, ts: 1, id: 2, sport: 'football', reason: 'source_removed' });
    send(0, { type: 'restored', channel: 'livescores', seq: 12, ts: 1, id: 2, sport: 'football' });
    send(0, { type: 'restored', channel: 'fixture:2', seq: 7, ts: 1, id: 2, sport: 'football' });
    await until(() => received[0]?.length === 3);
    expect(received[0]![2]).toEqual({ type: 'resync', channel: 'fixture:2' });
    send(0, { type: 'snapshot', channel: 'fixture:2', seq: 8, ts: 1, data: fixture(2) });
    send(0, { type: 'fixture', channel: 'livescores', seq: 13, ts: 1, id: 2, sport: 'football', data: fixture(2) });
    await until(() => stream.seqs.get('livescores') === 13 && stream.seqs.get('fixture:2') === 8);
    expect(stream.fixture('fixture:2')?.id).toBe(2);
    expect(stream.fixtures('livescores').map((f) => f.id).sort()).toEqual([1, 2]);
    expect(received[0]).toHaveLength(3); // only the fixture channel's resync
    stream.close();
  });

  it('a restored frame that also opens a seq gap sends one resync, not two', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:2']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:2', seq: 5, ts: 1, data: fixture(2) });
    send(0, { type: 'removed', channel: 'fixture:2', seq: 6, ts: 1, id: 2, sport: 'football', reason: 'source_removed' });
    send(0, { type: 'restored', channel: 'fixture:2', seq: 9, ts: 1, id: 2, sport: 'football' });
    send(0, { type: 'ping', ts: 1 });
    await until(() => stream.seqs.get('fixture:2') === 9 && (received[0]?.length ?? 0) >= 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(received[0]!.filter((f) => f.type === 'resync')).toEqual([{ type: 'resync', channel: 'fixture:2' }]);
    stream.close();
  });

  it('keeps a team:{id} channel as a fixture list, like league:{id} (2026-11-04)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['team:42']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'team:42', seq: 10, ts: 1, data: [fixture(1)] });
    send(0, { type: 'fixture', channel: 'team:42', seq: 11, ts: 1, id: 2, sport: 'football', data: fixture(2) });
    send(0, { type: 'delta', channel: 'team:42', seq: 12, ts: 1, id: 1, sport: 'football', changes: { lineupsConfirmed: true } });
    await until(() => stream.seqs.get('team:42') === 12);
    expect(stream.fixtures('team:42').map((f) => f.id).sort()).toEqual([1, 2]);
    expect(stream.fixtures('team:42').find((f) => f.id === 1)!.lineupsConfirmed).toBe(true);
    stream.close();
  });

  it('keeps an odds:{id} channel as an Odds merged by market key (2026-11-04)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['odds:7']);
    await until(() => received[0]?.length === 1);
    const market = (key: string, price: string) => ({ key, kind: 'winner', name: 'Full time', period: 'match', line: null, live: true, suspended: false, choices: [{ name: '1', outcome: 'home', fractional: price, decimal: 2, openingFractional: price, openingDecimal: 2, change: 'none', winning: null }] });
    send(0, { type: 'snapshot', channel: 'odds:7', seq: 5, ts: 1, data: { fixtureId: 7, updatedAt: '2026-11-04T03:00:00.000Z', markets: [market('winner', '1/1'), market('total:2.5', '1/1')] } });
    send(0, { type: 'odds', channel: 'odds:7', seq: 6, ts: 2, id: 7, sport: 'football', updatedAt: '2026-11-04T03:00:05.000Z', markets: [market('winner', '1/2'), market('winner:live', '4/6')], removed: ['total:2.5'] });
    await until(() => stream.seqs.get('odds:7') === 6);
    const odds = stream.odds('odds:7')!;
    expect(odds.updatedAt).toBe('2026-11-04T03:00:05.000Z');
    expect(odds.markets.map((m) => [m.key, m.choices[0]!.fractional])).toEqual([
      ['winner', '1/2'],
      ['winner:live', '4/6'],
    ]);
    expect(stream.fixture('odds:7')).toBeNull();
    stream.close();
  });

  it('keeps the scoutScores and scoutScore:{id} channels as one entry per fixture, replaced by each scoutScore frame (2026-12-16)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['scoutScores', 'scoutScore:7']);
    await until(() => received[0]?.length === 2);
    const score = (point: string) => ({ home: { current: 0, period: 3, point }, away: { current: 0, period: 2, point: '40' }, period: 'period1', serving: 'home', at: '2026-12-15T19:40:09.232Z' });
    // The state: `subscribed` gives the seq, a seq-less `scoutSnapshot` the values (2026-12-16).
    send(0, { type: 'subscribed', channel: 'scoutScores', seq: 3, ts: 1, replayed: 0 });
    send(0, { type: 'scoutSnapshot', channel: 'scoutScores', ts: 1, data: [{ id: 7, sport: 'tennis', scoutScore: score('30') }, { id: 8, sport: 'tennis', scoutScore: score('0') }] });
    send(0, { type: 'subscribed', channel: 'scoutScore:7', seq: 9, ts: 1, replayed: 0 });
    send(0, { type: 'scoutSnapshot', channel: 'scoutScore:7', ts: 1, data: { id: 7, sport: 'tennis', scoutScore: score('30') } });
    send(0, { type: 'scoutScore', channel: 'scoutScores', seq: 4, ts: 2, id: 7, sport: 'tennis', scoutScore: score('40') });
    send(0, { type: 'scoutScore', channel: 'scoutScores', seq: 5, ts: 3, id: 8, sport: 'tennis', scoutScore: null });
    send(0, { type: 'scoutScore', channel: 'scoutScore:7', seq: 10, ts: 2, id: 7, sport: 'tennis', scoutScore: score('40') });
    await until(() => stream.seqs.get('scoutScores') === 5 && stream.seqs.get('scoutScore:7') === 10);
    expect(stream.scoutScores().map((e) => [e.id, e.scoutScore.home.point])).toEqual([[7, '40']]);
    expect(stream.scoutScores('scoutScore:7').map((e) => e.scoutScore.home.point)).toEqual(['40']);
    expect(stream.fixtures('scoutScores')).toEqual([]);
    // Its own seq: no resync asked.
    expect(received[0]!.some((f) => f.type === 'resync')).toBe(false);
    // A gap: one resync, answered by subscribed + scoutSnapshot, after which the frames count on without another.
    send(0, { type: 'scoutScore', channel: 'scoutScores', seq: 8, ts: 4, id: 7, sport: 'tennis', scoutScore: score('A') });
    await until(() => received[0]!.filter((f) => f.type === 'resync').length === 1);
    send(0, { type: 'subscribed', channel: 'scoutScores', seq: 8, ts: 5, replayed: 0 });
    send(0, { type: 'scoutSnapshot', channel: 'scoutScores', ts: 5, data: [{ id: 9, sport: 'tennis', scoutScore: score('15') }] });
    send(0, { type: 'scoutScore', channel: 'scoutScores', seq: 9, ts: 6, id: 9, sport: 'tennis', scoutScore: score('30') });
    await until(() => stream.seqs.get('scoutScores') === 9);
    expect(stream.scoutScores().map((e) => [e.id, e.scoutScore.home.point])).toEqual([[9, '30']]);
    expect(received[0]!.filter((f) => f.type === 'resync')).toEqual([{ type: 'resync', channel: 'scoutScores' }]);
    stream.close();
  });

  it('keeps a race:{id} channel: race, raceSessions and raceResults frames each replace their part (protocol 5)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['race:5']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'race:5', seq: 1, ts: 1, data: { race: { id: 5, name: 'A' }, sessions: [], session: null, results: [] } });
    send(0, { type: 'race', channel: 'race:5', seq: 2, ts: 1, id: 5, sport: 'motorsport', data: { id: 5, name: 'B' } });
    send(0, { type: 'raceSessions', channel: 'race:5', seq: 3, ts: 1, id: 5, sport: 'motorsport', sessions: [{ id: 8, name: 'Race' }] });
    send(0, { type: 'raceResults', channel: 'race:5', seq: 4, ts: 1, id: 5, sport: 'motorsport', session: 8, results: [{ position: 1 }] });
    await until(() => stream.seqs.get('race:5') === 4);
    expect(stream.race('race:5')).toEqual({ race: { id: 5, name: 'B' }, sessions: [{ id: 8, name: 'Race' }], session: 8, results: [{ position: 1 }] });
    stream.close();
  });

  it('keeps a tracking:{id} channel as a TrackingSnapshot with ball frames, events by key and status (2026-11-12)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['tracking:7']);
    const balls: number[] = [];
    stream.on('ball', (f) => balls.push(f.seq));
    await until(() => received[0]?.length === 1);
    const summary = { fixtureId: 7, sport: 'tennis', coordinates: 'tennisCourt', final: false, complete: false, startedAt: null, ballFrames: 1, events: 1, timelineEvents: 0 };
    const event = (key: string, type: string) => ({ key, type, at: null, side: null, minute: null, second: null, period: null, set: 1, game: 1, position: null, endPosition: null, player: null, assist: null, playerIn: null, playerOut: null, outcome: null, goalType: null, serving: null, gameScore: null, pointOutcome: null, shots: null });
    const head = { channel: 'tracking:7', ts: 2, id: 7, sport: 'tennis' };
    send(0, { type: 'snapshot', channel: 'tracking:7', seq: 1, ts: 1, data: { fixtureId: 7, tracking: summary, ball: [{ at: '2026-11-12T10:00:00.000Z', x: 1, y: 2 }], events: [event('e1', 'serve')] } });
    send(0, { type: 'ball', ...head, seq: 2, frame: { at: '2026-11-12T10:00:01.000Z', x: 3, y: 4 } });
    send(0, { type: 'trackedEvent', ...head, seq: 3, event: event('e2', 'point') });
    send(0, { type: 'trackedEvent', ...head, seq: 4, event: event('e1', 'fault') });
    send(0, { type: 'trackingStatus', ...head, seq: 5, final: true, complete: false });
    await until(() => stream.seqs.get('tracking:7') === 5);
    const t = stream.tracking('tracking:7')!;
    expect(t.ball.map((f) => f.x)).toEqual([1, 3]);
    expect(t.events.map((e) => [e.key, e.type])).toEqual([
      ['e1', 'fault'],
      ['e2', 'point'],
    ]);
    expect(t.tracking).toMatchObject({ final: true, complete: false });
    expect(balls).toEqual([2]);
    expect(received[0]).toHaveLength(1); // no gap, no resync
    expect(stream.odds('tracking:7')).toBeNull();
    stream.close();
  });

  it('keeps the timeline of a tracking:{id} channel: timelineEvent upserts and removes by key (2026-11-13)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['tracking:8']);
    await until(() => received[0]?.length === 1);
    const summary = { fixtureId: 8, sport: 'darts', coordinates: 'none', final: false, complete: false, startedAt: null, ballFrames: 0, events: 0, timelineEvents: 1 };
    const darts = { score: 60, number: 20, multiplier: 3, ring: 'treble', doubleAttempt: false, dartsThrown: null, checkoutDouble: null, remaining: null, legs: null, sets: null };
    const tl = (key: string, type: string) => ({ key, type, name: null, at: null, side: 'home', minute: null, second: null, period: null, position: null, player: null, assists: [], points: null, penaltyMinutes: null, homeScore: null, awayScore: null, darts });
    const head = { channel: 'tracking:8', ts: 2, id: 8, sport: 'darts' };
    send(0, { type: 'snapshot', channel: 'tracking:8', seq: 1, ts: 1, data: { fixtureId: 8, tracking: summary, ball: [], events: [], timeline: [tl('t1', 'dartThrow')] } });
    send(0, { type: 'timelineEvent', ...head, seq: 2, op: 'upsert', key: 't2', event: tl('t2', 'visit') });
    send(0, { type: 'timelineEvent', ...head, seq: 3, op: 'upsert', key: 't1', event: tl('t1', 'checkout') });
    send(0, { type: 'timelineEvent', ...head, seq: 4, op: 'remove', key: 't2', event: null });
    await until(() => stream.seqs.get('tracking:8') === 4);
    expect(stream.tracking('tracking:8')!.timeline.map((e) => [e.key, e.type])).toEqual([['t1', 'checkout']]);
    stream.close();
  });

  it('asks for a resync on a seq gap and merges a fixture channel', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:7']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:7', seq: 10, ts: 1, data: fixture(7) });
    send(0, { type: 'delta', channel: 'fixture:7', seq: 12, ts: 1, id: 7, sport: 'football', changes: { homeScore: { current: 2 } } });
    await until(() => received[0]!.length === 2);
    expect(received[0]![1]).toEqual({ type: 'resync', channel: 'fixture:7' });
    expect(stream.fixture('fixture:7')!.homeScore.current).toBe(2);
    stream.close();
  });

  it('after a skipped frame and a cut before the snapshot, resumes from before the gap: nothing is lost (2026-12-24)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:7']);
    const seen: number[] = [];
    stream.on('delta', (f) => seen.push(f.seq));
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:7', seq: 10, ts: 1, data: fixture(7) });
    // 11 (the away goal) never arrives; the connection dies before the resync is answered.
    send(0, { type: 'delta', channel: 'fixture:7', seq: 12, ts: 1, id: 7, sport: 'football', changes: { homeScore: { current: 1 } } });
    send(0, { type: 'delta', channel: 'fixture:7', seq: 13, ts: 1, id: 7, sport: 'football', changes: { homeScore: { current: 2 } } });
    await until(() => seen.length === 2 && received[0]!.length >= 2);
    expect(received[0]!.slice(1)).toEqual([{ type: 'resync', channel: 'fixture:7' }]);
    sockets[0]!.close(1012, 'server restarting');
    await until(() => received[1]?.length === 1);
    expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'fixture:7', lastSeq: 10 });
    send(1, { type: 'delta', channel: 'fixture:7', seq: 11, ts: 1, id: 7, sport: 'football', changes: { awayScore: { current: 1 } } });
    send(1, { type: 'delta', channel: 'fixture:7', seq: 12, ts: 1, id: 7, sport: 'football', changes: { homeScore: { current: 1 } } });
    send(1, { type: 'delta', channel: 'fixture:7', seq: 13, ts: 1, id: 7, sport: 'football', changes: { homeScore: { current: 2 } } });
    send(1, { type: 'subscribed', channel: 'fixture:7', seq: 13, ts: 1, replayed: 3 });
    await until(() => seen.length === 5);
    expect(stream.fixture('fixture:7')).toMatchObject({ homeScore: { current: 2 }, awayScore: { current: 1 } });
    expect(received[1]).toHaveLength(1); // the replay is no gap
    stream.close();
  });

  it('a restored fixture cut off before its snapshot is asked for again after the reconnect (2026-12-24)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:2']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:2', seq: 5, ts: 1, data: null });
    send(0, { type: 'restored', channel: 'fixture:2', seq: 6, ts: 1, id: 2, sport: 'football' });
    await until(() => received[0]!.length === 2);
    sockets[0]!.close(1012, 'server restarting');
    await until(() => received[1]?.length === 1);
    expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'fixture:2', lastSeq: 5 });
    stream.close();
  });

  it('asks again when a resync stays unanswered, and holds a tracking channel still until its snapshot (2026-12-24)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['tracking:7']);
    await until(() => received[0]?.length === 1);
    const ball = (seq: number) => ({ type: 'ball', channel: 'tracking:7', seq, ts: 1, id: 7, sport: 'tennis', frame: { at: `t${seq}`, x: seq, y: 0 } });
    send(0, { type: 'snapshot', channel: 'tracking:7', seq: 1, ts: 1, data: { fixtureId: 7, tracking: null, ball: [], events: [] } });
    send(0, ball(3));
    await until(() => received[0]!.length === 2);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 11_000);
    send(0, ball(4));
    await new Promise((r) => setTimeout(r, 100));
    clock.mockRestore();
    expect(received[0]!.slice(1)).toEqual([{ type: 'resync', channel: 'tracking:7' }, { type: 'resync', channel: 'tracking:7' }]);
    expect(stream.tracking('tracking:7')!.ball).toEqual([]);
    send(0, { type: 'snapshot', channel: 'tracking:7', seq: 4, ts: 1, data: { fixtureId: 7, tracking: null, ball: [{ at: 't2', x: 2, y: 0 }, { at: 't3', x: 3, y: 0 }, { at: 't4', x: 4, y: 0 }], events: [] } });
    send(0, ball(5));
    await until(() => stream.seqs.get('tracking:7') === 5);
    expect(stream.tracking('tracking:7')!.ball.map((b) => b.x)).toEqual([2, 3, 4, 5]);
    stream.close();
  });

  it('hands a games frame (esports, 2026-12-12) to on(games), counts its seq and leaves the held fixture as it is', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:7']);
    const games: unknown[] = [];
    stream.on('games', (f) => games.push(f.games));
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:7', seq: 10, ts: 1, data: fixture(7) });
    const list = [{ id: 1, number: 1, status: 'finished', home: { score: 10, periods: { period1: 7, period2: 3 } }, away: { score: 13, periods: { period1: 5, period2: 8 } }, homeStartingSide: 'ct' }];
    send(0, { type: 'games', channel: 'fixture:7', seq: 11, ts: 1, id: 7, sport: 'esports', games: list });
    send(0, { type: 'delta', channel: 'fixture:7', seq: 12, ts: 1, id: 7, sport: 'esports', changes: { homeScore: { current: 1 } } });
    await until(() => stream.fixture('fixture:7')?.homeScore.current === 1);
    expect(games).toEqual([list]);
    // No seq gap: nothing but the subscribe was sent.
    expect(received[0]).toHaveLength(1);
    stream.close();
  });

  it('skips a frame type it does not know (an additive frame, e.g. pointByPoint for an older SDK): no error, its seq counted, the fixture as it is', async () => {
    const errors: unknown[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:7']);
    stream.on('error', (e) => errors.push(e));
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'fixture:7', seq: 10, ts: 1, data: fixture(7) });
    send(0, { type: 'someFutureFrame', channel: 'fixture:7', seq: 11, ts: 1, id: 7, sport: 'tennis', anything: { nested: [1, 2] } });
    send(0, { type: 'delta', channel: 'fixture:7', seq: 12, ts: 1, id: 7, sport: 'tennis', changes: { homeScore: { current: 1 } } });
    await until(() => stream.fixture('fixture:7')?.homeScore.current === 1);
    expect(errors).toEqual([]);
    // No seq gap: nothing but the subscribe was sent.
    expect(received[0]).toHaveLength(1);
    stream.close();
  });

  it('reconnects with a fresh ticket and the last seq after the server drops the connection', async () => {
    const errors: unknown[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    stream.on('error', (e) => errors.push(e));
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 500, ts: 1, data: [] });
    await until(() => stream.seqs.get('livescores') === 500);
    sockets[0]!.close(1001, 'going away');
    await until(() => received[1]?.length === 1, 5000);
    expect(errors).toEqual([]);
    expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'livescores', lastSeq: 500 });
    expect(tickets).toBe(2);
    stream.close();
  });

  it('reconnects with the last seq after the connection is cut without a close frame (1006)', async () => {
    const closes: { code: number; reason: string }[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    const errors: unknown[] = [];
    stream.on('close', (c) => closes.push(c));
    stream.on('error', (e) => errors.push(e));
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 42, ts: 1, data: [] });
    await until(() => stream.seqs.get('livescores') === 42);
    sockets[0]!.terminate();
    await until(() => received[1]?.length === 1, 5000);
    expect(closes[0]?.code).toBe(1006);
    // A drop is a quiet reconnect: the app hears `close` / `reconnected`, never `error` (Cloudflare cuts, 2026-12-10).
    expect(errors).toEqual([]);
    expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'livescores', lastSeq: 42 });
    expect(tickets).toBe(2);
    stream.close();
  });

  it('reconnects at once (no backoff) with the last seq on close 1012, server restarting (2026-11-11)', async () => {
    const waits: number[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores'], { onReconnecting: (_n, ms) => void waits.push(ms) });
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 700, ts: 1, data: [] });
    await until(() => stream.seqs.get('livescores') === 700);
    sockets[0]!.close(1012, 'server restarting; reconnect');
    await until(() => received[1]?.length === 1, 1000);
    expect(waits[0]).toBeLessThan(250);
    expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'livescores', lastSeq: 700 });
    stream.close();
  });

  it('ends with an error on a policy close other than an invalid ticket', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    await until(() => received[0]?.length === 1);
    sockets[0]!.close(1008, 'api key revoked or account inactive');
    await expect(stream.done).rejects.toMatchObject({ code: 'ws_closed', closeCode: 1008, status: undefined, message: expect.stringContaining('revoked') as unknown });
    expect(tickets).toBe(1);
  });

  it('ends at once when the ticket is refused (403)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch(403), maxRetries: 0 }).stream(['livescores']);
    const err = await stream.done.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SportsAPIError);
    expect(err).toMatchObject({ status: 403, code: 'ws_not_available' });
  });

  it('ends at once when the Free trial is over (402 on the ticket)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch(402, 'free_trial_ended'), maxRetries: 0 }).stream(['livescores']);
    await expect(stream.done).rejects.toMatchObject({ status: 402, code: 'free_trial_ended' });
    expect(tickets).toBe(1);
  });

  it('ends at once when the quota is used up (429 quota_exceeded on the ticket), reporting it to on(error)', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch(429, 'quota_exceeded'), maxRetries: 0 }).stream(['livescores']);
    const errors: unknown[] = [];
    stream.on('error', (e) => errors.push(e));
    await expect(stream.done).rejects.toMatchObject({ status: 429, code: 'quota_exceeded' });
    expect(errors).toHaveLength(1);
    expect(tickets).toBe(1);
  });

  it('calls onReconnected with the time down, like on(reconnected)', async () => {
    const downs: number[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores'], { onReconnected: (ms) => void downs.push(ms) });
    await until(() => received[0]?.length === 1);
    sockets[0]!.close(1012, 'restart');
    await until(() => downs.length === 1);
    expect(downs[0]).toBeGreaterThanOrEqual(0);
    stream.close();
  });

  it('ends with protocol_mismatch when the server speaks another protocol, without subscribing', async () => {
    protocol = 6;
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    await expect(stream.done).rejects.toMatchObject({ code: 'protocol_mismatch' });
    expect(received[0]).toEqual([]);
    expect(tickets).toBe(1);
  });

  it('waits at least 30 s after close 1013 (connection limit)', async () => {
    const waits: number[] = [];
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores'], { onReconnecting: (_n, ms) => waits.push(ms) });
    await until(() => received[0]?.length === 1);
    sockets[0]!.close(1013, 'connection limit');
    await until(() => waits.length === 1);
    expect(waits[0]).toBeGreaterThanOrEqual(30_000);
    stream.close();
  });

  it('hands frames to the async iterator', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    await until(() => received[0]?.length === 1);
    send(0, { type: 'snapshot', channel: 'livescores', seq: 1, ts: 1, data: [] });
    const types: string[] = [];
    for await (const frame of stream) {
      types.push(frame.type);
      if (frame.type === 'snapshot') break;
    }
    expect(types).toEqual(['welcome', 'snapshot']);
  });

  it('keeps at most 1,000 frames for an iterator nobody started', async () => {
    const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
    await until(() => received[0]?.length === 1);
    for (let seq = 1; seq <= 1_200; seq++) send(0, { type: 'snapshot', channel: 'livescores', seq, ts: seq, data: [] });
    let last = 0;
    stream.on('snapshot', (f) => (last = f.seq));
    await until(() => last === 1_200);
    const first = await stream[Symbol.asyncIterator]().next();
    // welcome + 1,200 snapshots arrived; the oldest 201 were dropped.
    expect(first.value).toMatchObject({ type: 'snapshot', seq: 201 });
    stream.close();
  });

  describe('a connection that dies without a close (2026-11-14)', () => {
    it('socketSilent: more than 2.5 heartbeats with no frame', () => {
      expect(socketSilent(0, 75_000, 30_000)).toBe(false);
      expect(socketSilent(0, 75_001, 30_000)).toBe(true);
      expect(socketSilent(0, 75_001)).toBe(true);
    });

    it('drops a silent connection, reconnects at once with the last seq and says reconnected', async () => {
      heartbeatMs = 100;
      const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['fixture:5']);
      const closes: { code: number; reason: string }[] = [];
      const back: number[] = [];
      stream.on('close', (c) => closes.push(c));
      stream.on('reconnected', (r) => back.push(r.downMs));
      await until(() => received[0]?.length === 1);
      send(0, { type: 'snapshot', channel: 'fixture:5', seq: 9, ts: 1, data: fixture(5) });
      // The server goes quiet (the network changed under it): no ping, no close.
      await until(() => received[1]?.length === 1, 2000);
      expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'fixture:5', lastSeq: 9 });
      expect(closes[0]).toEqual({ code: 1006, reason: 'heartbeat timeout' });
      expect(back).toHaveLength(1);
      expect(stream.fixture('fixture:5')).toMatchObject({ id: 5 });
      stream.close();
      await stream.done;
    });

    it('keeps a connection the server pings', async () => {
      heartbeatMs = 100;
      const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
      await until(() => received[0]?.length === 1);
      const ping = setInterval(() => send(0, { type: 'ping', ts: Date.now() }), 60);
      await new Promise((r) => setTimeout(r, 600));
      clearInterval(ping);
      expect(sockets).toHaveLength(1);
      stream.close();
    });

    it('reconnects at once when the browser comes back online, and on reconnect()', async () => {
      const target = new EventTarget();
      vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
      vi.stubGlobal('removeEventListener', target.removeEventListener.bind(target));
      const stream = new SportsAPI({ apiKey: 'k', fetch: ticketFetch() }).stream(['livescores']);
      let back = 0;
      stream.on('reconnected', () => back++);
      await until(() => received[0]?.length === 1);
      target.dispatchEvent(new Event('online'));
      await until(() => received[1]?.length === 1);
      expect(received[1]![0]).toEqual({ type: 'subscribe', channel: 'livescores' });
      stream.reconnect();
      await until(() => received[2]?.length === 1);
      await until(() => back === 2);
      stream.close();
      // Closed for good: the listener is gone, an online event opens nothing.
      target.dispatchEvent(new Event('online'));
      await new Promise((r) => setTimeout(r, 100));
      expect(sockets).toHaveLength(3);
    });
  });
});

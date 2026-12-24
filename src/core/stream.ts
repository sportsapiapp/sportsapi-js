import { SportsAPIError } from './errors.js';
import type { WebSocketConstructor, WebSocketLike } from './client.js';
import { mergeOdds, mergePatch, mergeTracking } from './merge.js';
import type { Fixture, Odds, RaceSnapshot, ScoutScoreEntry, TrackingSnapshot, WsFrame } from '../generated/types.js';

/** The WebSocket protocol version this client speaks; a `welcome` naming another ends the stream. */
export const PROTOCOL_VERSION = 5;
const LIVE_TYPES = new Set(['inprogress', 'interrupted', 'willcontinue']);
const BACKOFF_MAX_MS = 30_000;
const CONNECTION_LIMIT_WAIT_MS = 30_000;
/** Close 1012: the server is restarting (a deploy) — reconnect at once (spread over this much), another server answers. */
const CLOSE_RESTART = 1012;
const RESTART_SPREAD_MS = 250;
/** Frames kept for the async iterator while nothing reads them. */
const MAX_QUEUED_FRAMES = 1_000;
/** The server's heartbeat until a `welcome` names it (ms; the server sends a `ping` frame every heartbeat). */
const DEFAULT_HEARTBEAT_MS = 30_000;
/** A connection that brought nothing — not even the server's `ping` — for this many heartbeats is dead. */
const SILENT_HEARTBEATS = 2.5;

/**
 * True when a connection has gone silent: the server sends a `ping` frame every `heartbeatMs`, so nothing for longer
 * than {@link SILENT_HEARTBEATS} heartbeats means it died without a close. A network change (another Wi-Fi, a new
 * public IP) or a laptop's sleep leaves the runtime holding a socket the server dropped long ago, and no `close` event
 * ever comes (2026-11-14: a page's live data stood still for eleven minutes).
 */
export function socketSilent(lastFrameAt: number, now: number, heartbeatMs: number = DEFAULT_HEARTBEAT_MS): boolean {
  return now - lastFrameAt > heartbeatMs * SILENT_HEARTBEATS;
}

/** An unanswered `resync` is sent again with the channel's next frame after this long. */
const RESYNC_RETRY_MS = 10_000;

/** A channel whose state misses something until its next full state: `resume` is the last seq before that. */
interface Gap {
  resume: number | undefined;
  askedAt: number;
}

/** What the stream needs of a browser's `window` / `document` (absent on servers). */
interface WakeTarget {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export interface StreamOptions {
  /** Called before every reconnect attempt with its number and the wait in ms. */
  onReconnecting?: (attempt: number, waitMs: number) => void;
  /** Called after every reconnect, once the channels are subscribed again, with how long the stream was down (ms):
   * read REST again for what you show. The same as `on('reconnected')`. */
  onReconnected?: (downMs: number) => void;
}

/** What `stream()` needs from the client: a fresh ticket URL per connection. */
export interface StreamTransport {
  mintTicket(): Promise<string>;
  WebSocket: WebSocketConstructor | undefined;
}

type FrameOf<K extends WsFrame['type']> = Extract<WsFrame, { type: K }>;
type Listener<T> = (value: T) => void;
interface Events {
  frame: WsFrame;
  open: { protocol: number; heartbeatMs: number; maxChannels: number; replay: boolean };
  close: { code: number; reason: string };
  error: SportsAPIError;
  /** The stream is back after a drop (the `welcome` of a connection after the first): the channels are subscribed
   * again, but what happened while it was down may not all come back as frames (no replay on your plan, or a gap
   * longer than the replay window) — read REST again for what you show. `downMs`: since the previous connection
   * ended. */
  reconnected: { downMs: number };
}

/** A channel's state as the stream keeps it. */
export type ChannelState =
  | { kind: 'fixtures'; fixtures: Map<number, Fixture> }
  | { kind: 'fixture'; fixture: Fixture | null }
  | { kind: 'race'; race: RaceSnapshot | null }
  | { kind: 'odds'; odds: Odds | null }
  | { kind: 'tracking'; tracking: TrackingSnapshot | null }
  | { kind: 'scout'; scores: Map<number, ScoutScoreEntry> };

function emptyState(channel: string): ChannelState {
  if (channel.startsWith('fixture:')) return { kind: 'fixture', fixture: null };
  if (channel.startsWith('race:')) return { kind: 'race', race: null };
  if (channel.startsWith('odds:')) return { kind: 'odds', odds: null };
  if (channel.startsWith('tracking:')) return { kind: 'tracking', tracking: null };
  if (channel === 'scoutScores' || channel.startsWith('scoutScore:')) return { kind: 'scout', scores: new Map() };
  return { kind: 'fixtures', fixtures: new Map() };
}

const isLive = (f: Fixture): boolean => LIVE_TYPES.has((f as { status?: { type?: string } }).status?.type ?? '');

/**
 * A live WebSocket connection (protocol 5) that keeps itself up: a fresh ticket per connection,
 * re-subscription with the last seq held (Business and Enterprise replay), `resync` on a seq gap, and the merged
 * state of every channel (`fixtures()`, `fixture()`, `race()`, `odds()`, `tracking()`). Frames reach `on('frame')`, the
 * per-type listeners and the async iterator. Fatal: a ticket refused (401, 402, 403, a 429 quota) or a 1008 close
 * other than `invalid ticket` (key revoked, account inactive, plan changed). Close 1012 (server restarting)
 * reconnects at once instead of after the backoff. A connection silent for 2.5 heartbeats (`socketSilent`) is dropped
 * and opened again at once, and so is any connection when a browser comes back `online`; a page shown again checks
 * for silence. `on('reconnected')` says when to read REST again.
 */
export class Stream implements AsyncIterable<WsFrame> {
  readonly #transport: StreamTransport;
  readonly #options: StreamOptions;
  readonly #channels = new Set<string>();
  readonly #seq = new Map<string, number>();
  readonly #gaps = new Map<string, Gap>();
  readonly #state = new Map<string, ChannelState>();
  readonly #listeners = new Map<string, Set<Listener<never>>>();
  readonly #queue: WsFrame[] = [];

  #waiters: { resolve: (r: IteratorResult<WsFrame>) => void; reject: (e: unknown) => void }[] = [];
  #ws: WebSocketLike | null = null;
  #open = false;
  #closed = false;
  #fatal: SportsAPIError | null = null;
  #attempt = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** When the current connection last brought a frame (or was opened). */
  #lastFrameAt = 0;
  #heartbeatMs = DEFAULT_HEARTBEAT_MS;
  #watchdog: ReturnType<typeof setTimeout> | null = null;
  /** A connection had its `welcome` before: the next `welcome` is a reconnect. */
  #welcomed = false;
  #downSince: number | null = null;
  readonly #wake: (() => void) | null = null;
  readonly #online: (() => void) | null = null;
  readonly #done: Promise<void>;
  #finish!: (e?: SportsAPIError) => void;

  constructor(transport: StreamTransport, channels: readonly string[], options: StreamOptions = {}) {
    if (transport.WebSocket === undefined) {
      throw new SportsAPIError('No global WebSocket in this runtime (Node ≥ 22 has one): pass `WebSocket` in the client options.', { code: 'missing_websocket' });
    }
    this.#transport = transport;
    this.#options = options;
    for (const c of channels) {
      this.#channels.add(c);
      this.#state.set(c, emptyState(c));
    }
    this.#done = new Promise<void>((resolve, reject) => {
      this.#finish = (e) => (e ? reject(e) : resolve());
    });
    // A stream nobody awaits must not raise an unhandled rejection; `done` re-exposes it.
    this.#done.catch(() => undefined);
    // A browser coming back online or a page shown again after a sleep: the socket may be one the server dropped.
    const win = wakeTarget(globalThis);
    const doc = wakeTarget((globalThis as { document?: unknown }).document);
    if (win) {
      this.#online = () => this.#checkAlive(true);
      win.addEventListener('online', this.#online);
    }
    if (doc) {
      this.#wake = () => {
        if ((doc as { visibilityState?: string }).visibilityState !== 'hidden') this.#checkAlive(false);
      };
      doc.addEventListener('visibilitychange', this.#wake);
    }
    void this.#connect();
  }

  /** Settles when the stream ends: resolves after `close()`, rejects with the fatal error. */
  get done(): Promise<void> {
    return this.#done;
  }

  /** Listen to every frame (`frame`), one frame type (`delta`, `snapshot`, …), `open`, `close` or `error`. Returns the unsubscribe function. */
  on<K extends keyof Events>(event: K, fn: Listener<Events[K]>): () => void;
  on<K extends WsFrame['type']>(event: K, fn: Listener<FrameOf<K>>): () => void;
  on(event: string, fn: Listener<never>): () => void {
    let set = this.#listeners.get(event);
    if (!set) this.#listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  /** Add a channel (`livescores`, `sport:{slug}`, `fixture:{id}`, `league:{id}`, `team:{id}`, `race:{id}`, `odds:{id}`, `tracking:{id}`). */
  subscribe(channel: string): void {
    if (this.#channels.has(channel)) return;
    this.#channels.add(channel);
    this.#state.set(channel, emptyState(channel));
    if (this.#open) this.#send({ type: 'subscribe', channel });
  }

  unsubscribe(channel: string): void {
    if (!this.#channels.delete(channel)) return;
    this.#seq.delete(channel);
    this.#gaps.delete(channel);
    this.#state.delete(channel);
    if (this.#open) this.#send({ type: 'unsubscribe', channel });
  }

  /** The fixtures a list channel holds now (livescores, sport:, league:, team:). */
  fixtures(channel = 'livescores'): Fixture[] {
    const s = this.#state.get(channel);
    return s?.kind === 'fixtures' ? [...s.fixtures.values()] : [];
  }

  /** The fixture of a `fixture:{id}` channel, merged up to the last delta. */
  fixture(channel: string): Fixture | null {
    const s = this.#state.get(channel);
    return s?.kind === 'fixture' ? s.fixture : null;
  }

  /** The race of a `race:{id}` channel. */
  race(channel: string): RaceSnapshot | null {
    const s = this.#state.get(channel);
    return s?.kind === 'race' ? s.race : null;
  }

  /** The betting odds of an `odds:{id}` channel (Business and Enterprise; since 2026-11-04), merged up to the last `odds` frame. */
  odds(channel: string): Odds | null {
    const s = this.#state.get(channel);
    return s?.kind === 'odds' ? s.odds : null;
  }

  /**
   * The tracking data of a `tracking:{id}` channel (Enterprise; since 2026-11-12): the snapshot's summary, ball frames and
   * tracked events and timeline events, with every later `ball` frame appended, `trackedEvent` added by key,
   * `timelineEvent` upserted or removed by key (since 2026-11-13) and `trackingStatus` applied.
   */
  tracking(channel: string): TrackingSnapshot | null {
    const s = this.#state.get(channel);
    return s?.kind === 'tracking' ? s.tracking : null;
  }

  /**
   * The scout scores of a `scoutScores` or `scoutScore:{id}` channel (Business and Enterprise; since 2026-12-16): the fastest available
   * score from the live scout feed; may rarely be corrected (about 0.3 % of points); the canonical score fields remain
   * authoritative. One entry per in-play fixture that has one, replaced by each `scoutScore` frame.
   */
  scoutScores(channel = 'scoutScores'): ScoutScoreEntry[] {
    const s = this.#state.get(channel);
    return s?.kind === 'scout' ? [...s.scores.values()] : [];
  }

  /** The last seq held per channel. */
  get seqs(): ReadonlyMap<string, number> {
    return this.#seq;
  }

  /** End the stream for good. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#ws?.close(1000, 'client closed');
    this.#end();
  }

  /** Drop the connection and connect again at once, as after a network change (`online` does this by itself). */
  reconnect(): void {
    this.#checkAlive(true);
  }

  [Symbol.asyncIterator](): AsyncIterator<WsFrame> {
    return {
      next: () => {
        const frame = this.#queue.shift();
        if (frame) return Promise.resolve({ value: frame, done: false });
        if (this.#fatal) return Promise.reject(this.#fatal);
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }));
      },
      return: () => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }

  #emit(event: string, value: unknown): void {
    for (const fn of this.#listeners.get(event) ?? []) (fn as Listener<unknown>)(value);
  }

  #send(frame: object): void {
    this.#ws?.send(JSON.stringify(frame));
  }

  #end(error?: SportsAPIError): void {
    if (error) this.#fatal = error;
    this.#closed = true;
    this.#stopWatchdog();
    if (this.#online) wakeTarget(globalThis)?.removeEventListener('online', this.#online);
    if (this.#wake) wakeTarget((globalThis as { document?: unknown }).document)?.removeEventListener('visibilitychange', this.#wake);
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) {
      if (error) w.reject(error);
      else w.resolve({ value: undefined, done: true });
    }
    this.#finish(error);
  }

  #fail(error: SportsAPIError): void {
    if (this.#closed) return;
    this.#emit('error', error);
    this.#ws?.close(1000, 'client closed');
    this.#end(error);
  }

  async #connect(): Promise<void> {
    if (this.#closed) return;
    let url: string;
    try {
      url = await this.#transport.mintTicket();
    } catch (e) {
      const err = e instanceof SportsAPIError ? e : new SportsAPIError(String(e), { cause: e });
      // Refused for good: a bad key (401), the Free trial over (402), no WebSocket on the plan or a blocked IP (403),
      // the quota used up (429 other than `rate_limited`, which the request already waited out).
      if (err.status === 401 || err.status === 402 || err.status === 403 || (err.status === 429 && err.code !== 'rate_limited')) return this.#fail(err);
      this.#emit('error', err);
      return this.#reconnect();
    }
    if (this.#closed) return;
    const ws = new this.#transport.WebSocket!(url);
    this.#ws = ws;
    this.#lastFrameAt = Date.now();
    this.#heartbeatMs = DEFAULT_HEARTBEAT_MS;
    this.#armWatchdog();
    ws.onmessage = (ev) => {
      if (this.#ws !== ws) return;
      this.#lastFrameAt = Date.now();
      this.#onMessage(typeof ev.data === 'string' ? ev.data : String(ev.data));
    };
    ws.onerror = () => undefined; // the close that follows decides
    ws.onclose = (ev) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#open = false;
      this.#stopWatchdog();
      this.#downSince ??= Date.now();
      this.#emit('close', { code: ev.code, reason: ev.reason });
      if (this.#closed) return;
      if (ev.code === 1008 && ev.reason !== 'invalid ticket') {
        return this.#fail(new SportsAPIError(`Connection closed: ${ev.reason || 'policy violation'}`, { code: 'ws_closed', closeCode: ev.code }));
      }
      this.#reconnect(ev.code === 1013 ? CONNECTION_LIMIT_WAIT_MS : 0, ev.code === CLOSE_RESTART);
    };
  }

  /** Check the connection again when it may have gone silent (`socketSilent`); a timer, re-armed for the moment it
   * would. */
  #armWatchdog(): void {
    this.#stopWatchdog();
    const due = this.#lastFrameAt + this.#heartbeatMs * SILENT_HEARTBEATS - Date.now();
    this.#watchdog = setTimeout(() => {
      this.#watchdog = null;
      this.#checkAlive(false);
    }, Math.max(0, due) + 50);
  }

  #stopWatchdog(): void {
    if (this.#watchdog) clearTimeout(this.#watchdog);
    this.#watchdog = null;
  }

  /**
   * Drop the connection when it is silent (or `force`: the network changed) and connect again at once; while waiting
   * to reconnect, `force` cuts the wait short. A connection that is fine is checked again later.
   */
  #checkAlive(force: boolean): void {
    if (this.#closed) return;
    const ws = this.#ws;
    if (!ws) {
      if (force && this.#timer) {
        clearTimeout(this.#timer);
        this.#timer = null;
        void this.#connect();
      }
      return;
    }
    if (!force && !socketSilent(this.#lastFrameAt, Date.now(), this.#heartbeatMs)) return this.#armWatchdog();
    this.#ws = null;
    this.#open = false;
    this.#stopWatchdog();
    this.#downSince ??= Date.now();
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      ws.close(1000, 'silent');
    } catch {
      // a socket that cannot even close is already gone; the new connection is what matters
    }
    this.#emit('close', { code: 1006, reason: force ? 'network changed' : 'heartbeat timeout' });
    // At once after a connection that had its welcome; one that never did backs off as usual.
    if (this.#attempt === 0) {
      this.#attempt++;
      this.#options.onReconnecting?.(this.#attempt, 0);
      void this.#connect();
    } else {
      this.#reconnect();
    }
  }

  /** `restart` (close 1012) skips the backoff — once: a connection that is closed again before its `welcome`
   * waits as usual. */
  #reconnect(minWaitMs = 0, restart = false): void {
    if (this.#closed) return;
    const base = Math.min(BACKOFF_MAX_MS, 1000 * 2 ** this.#attempt);
    const wait = restart && this.#attempt === 0 ? Math.random() * RESTART_SPREAD_MS : Math.max(minWaitMs, base * (0.7 + Math.random() * 0.6));
    this.#attempt++;
    this.#options.onReconnecting?.(this.#attempt, wait);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#connect();
    }, wait);
  }

  #onMessage(raw: string): void {
    let frame: WsFrame;
    try {
      frame = JSON.parse(raw) as WsFrame;
    } catch {
      return; // the server only sends JSON; a broken frame is not ours to raise
    }
    if (frame.type === 'welcome') {
      if (frame.protocol !== PROTOCOL_VERSION) {
        return this.#fail(new SportsAPIError(`The server speaks protocol ${frame.protocol}; this SDK speaks ${PROTOCOL_VERSION}. Update the SDK.`, { code: 'protocol_mismatch' }));
      }
      this.#open = true;
      this.#attempt = 0;
      this.#heartbeatMs = typeof frame.heartbeatMs === 'number' && Number.isFinite(frame.heartbeatMs) && frame.heartbeatMs > 0 ? frame.heartbeatMs : DEFAULT_HEARTBEAT_MS;
      this.#armWatchdog();
      this.#emit('open', { protocol: frame.protocol, heartbeatMs: frame.heartbeatMs, maxChannels: frame.maxChannels, replay: frame.replay });
      for (const channel of this.#channels) {
        const lastSeq = this.#rewind(channel);
        this.#send(lastSeq === undefined ? { type: 'subscribe', channel } : { type: 'subscribe', channel, lastSeq });
      }
      if (this.#welcomed) {
        const downMs = this.#downSince === null ? 0 : Date.now() - this.#downSince;
        this.#emit('reconnected', { downMs });
        this.#options.onReconnected?.(downMs);
      }
      this.#welcomed = true;
      this.#downSince = null;
    } else {
      this.#apply(frame);
    }
    this.#emit('frame', frame);
    this.#emit(frame.type, frame);
    const waiter = this.#waiters.shift();
    if (waiter) waiter.resolve({ value: frame, done: false });
    else {
      // Bounded: a stream read only through `on()` (a long-lived web page) must not keep every frame it
      // ever received for an iterator nobody started. The oldest frames go first.
      this.#queue.push(frame);
      if (this.#queue.length > MAX_QUEUED_FRAMES) this.#queue.splice(0, this.#queue.length - MAX_QUEUED_FRAMES);
    }
  }

  /** The seq a new connection resumes `channel` from: the last one held, or the last before a gap no full state has
   * closed yet, so that the replay brings the missed frames too. */
  #rewind(channel: string): number | undefined {
    const gap = this.#gaps.get(channel);
    if (gap) {
      this.#gaps.delete(channel);
      if (gap.resume === undefined) this.#seq.delete(channel);
      else this.#seq.set(channel, gap.resume);
    }
    return this.#seq.get(channel);
  }

  /** Ask for the channel's full state; one request at a time, again when it stays unanswered. */
  #needState(channel: string, last: number | undefined): void {
    const gap = this.#gaps.get(channel);
    const now = Date.now();
    if (gap && now - gap.askedAt < RESYNC_RETRY_MS) return;
    this.#gaps.set(channel, { resume: gap ? gap.resume : last, askedAt: now });
    this.#send({ type: 'resync', channel });
  }

  /** Seq bookkeeping and the channel's state. */
  #apply(frame: WsFrame): void {
    const channel = 'channel' in frame && typeof frame.channel === 'string' ? frame.channel : undefined;
    if (channel === undefined || !this.#channels.has(channel)) return;
    if (/snapshot$/i.test(frame.type)) this.#gaps.delete(channel);
    if ('seq' in frame && typeof frame.seq === 'number') {
      const last = this.#seq.get(channel);
      const fresh = frame.type === 'snapshot' || frame.type === 'subscribed';
      // The source brought a removed fixture back (since 2026-12-16). A list gets it again in its `fixture` frame; a
      // fixture channel holds null, which deltas cannot merge into, so it needs its full state.
      const restored = frame.type === 'restored' && channel.startsWith('fixture:');
      if (!fresh && (restored || this.#gaps.has(channel) || (last !== undefined && frame.seq !== last + 1))) this.#needState(channel, last);
      this.#seq.set(channel, frame.seq);
    }
    const state = this.#state.get(channel);
    if (!state) return;
    switch (frame.type) {
      case 'snapshot':
        if (state.kind === 'fixtures') {
          state.fixtures = new Map((frame.data as Fixture[]).map((f) => [f.id, f]));
        } else if (state.kind === 'fixture') {
          state.fixture = frame.data as Fixture | null;
        } else if (state.kind === 'odds') {
          state.odds = frame.data as Odds | null;
        } else if (state.kind === 'tracking') {
          state.tracking = frame.data as TrackingSnapshot | null;
        } else if (state.kind !== 'scout') {
          state.race = frame.data as RaceSnapshot | null;
        }
        break;
      case 'fixture':
        if (state.kind === 'fixtures') state.fixtures.set(frame.id, frame.data);
        break;
      case 'removed':
        // The source deleted the fixture (since 2026-12-14): it leaves the set; a fixture channel holds nothing.
        if (state.kind === 'fixtures') state.fixtures.delete(frame.id);
        else if (state.kind === 'fixture') state.fixture = null;
        break;
      case 'delta':
        if (state.kind === 'fixtures') {
          const held = state.fixtures.get(frame.id);
          if (!held) break; // protocol 4 sends a fixture frame first
          const merged = mergePatch(held, frame.changes);
          if (isLive(merged)) state.fixtures.set(frame.id, merged);
          else state.fixtures.delete(frame.id);
        } else if (state.kind === 'fixture' && state.fixture) {
          state.fixture = mergePatch(state.fixture, frame.changes);
        }
        break;
      case 'race':
        if (state.kind === 'race' && state.race) state.race = { ...state.race, race: frame.data };
        break;
      case 'raceSessions':
        if (state.kind === 'race' && state.race) state.race = { ...state.race, sessions: frame.sessions };
        break;
      case 'raceResults':
        if (state.kind === 'race' && state.race) state.race = { ...state.race, session: frame.session, results: frame.results };
        break;
      case 'odds':
        if (state.kind === 'odds' && state.odds) state.odds = mergeOdds(state.odds, frame);
        break;
      case 'ball':
      case 'trackedEvent':
      case 'timelineEvent':
      case 'trackingStatus':
      case 'scoutSpots':
      case 'rallyEvent':
        // Its lists are in arrival order: after a gap they wait for the full state (or the replay).
        if (state.kind === 'tracking' && state.tracking && !this.#gaps.has(channel)) state.tracking = mergeTracking(state.tracking, frame);
        break;
      case 'scoutSnapshot':
        // The scout channels' state (no seq: the `subscribed` frame just before it gave it).
        if (state.kind === 'scout') {
          const entries = Array.isArray(frame.data) ? frame.data : frame.data ? [frame.data] : [];
          state.scores = new Map(entries.map((e) => [e.id, e]));
        }
        break;
      case 'scoutScore':
        if (state.kind === 'scout') {
          if (frame.scoutScore === null) state.scores.delete(frame.id);
          else state.scores.set(frame.id, { id: frame.id, sport: frame.sport, scoutScore: frame.scoutScore });
        }
        break;
      default:
        break;
    }
  }
}

/** `v` when it can take event listeners (a browser's `window` / `document`), else null. */
function wakeTarget(v: unknown): WakeTarget | null {
  if (typeof v !== 'object' || v === null) return null;
  const t = v as Partial<WakeTarget>;
  return typeof t.addEventListener === 'function' && typeof t.removeEventListener === 'function' ? (t as WakeTarget) : null;
}

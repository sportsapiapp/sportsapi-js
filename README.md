# @sportsapiapp/sportsapi — the SportsAPI SDK for TypeScript and JavaScript

Live scores, fixtures, standings, lineups, statistics and more for 20+ sports — REST and
WebSocket — from [SportsAPI](https://sportsapi.app). Zero runtime dependencies, ESM + CJS with
types, Node ≥ 22, Deno, Bun, browsers and edge runtimes.

```bash
npm install @sportsapiapp/sportsapi      # or: pnpm add @sportsapiapp/sportsapi · yarn add @sportsapiapp/sportsapi · bun add @sportsapiapp/sportsapi
```

Each npm release is built and published by this repository's release workflow with
[npm provenance](https://docs.npmjs.com/generating-provenance-statements), so the package page links
the exact commit and build it came from.

From source (GitHub; the package builds itself on install through its `prepare` script):
`npm install github:sportsapiapp/sportsapi-js`. pnpm 10+ runs that build only when allowed: add the
entry its error message names under `allowBuilds:` in your `pnpm-workspace.yaml`.

Get an API key at [sportsapi.app](https://sportsapi.app); the full API reference is at
[sportsapi.app/docs](https://sportsapi.app/docs).

## REST

```ts
import { SportsAPI, NotFoundError } from '@sportsapiapp/sportsapi';

const client = new SportsAPI(); // reads SPORTSAPI_API_KEY, or new SportsAPI({ apiKey })

const { data: live } = await client.livescores.list({ sport: 'football' });
console.log(live.length, 'live');

// The Premier League (find ids with client.search.query({ q: 'Premier League' })):
// its newest season, the table and the latest match
const { data: seasons } = await client.leagues.seasons(195828);
const season = seasons[0].id;
const { data: table } = await client.leagues.standings(195828, { season });
const { data: recent } = await client.leagues.fixtures(195828, { season, type: 'recent' });
const { data: lineups } = await client.fixtures.lineups(recent[0].id);
console.log(table.length, 'teams', lineups.confirmed);

try {
  await client.fixtures.get(999_999_999);
} catch (e) {
  if (e instanceof NotFoundError) console.error(e.code); // not_found | no_data | not_supported
}
```

Every method returns the API's `{ data, meta }` envelope, typed. Path parameters come first, in
path order; then one object of query parameters (names as in the API docs). The key comes from
`apiKey` or `SPORTSAPI_API_KEY`; `baseUrl` (or `SPORTSAPI_BASE_URL`) points elsewhere.

**Errors**: `SportsAPIError` with `status`, `code`, `retryAfter`, `rateLimit` and the raw `body`;
subclasses `BadRequestError` (400), `AuthenticationError` (401), `PaymentRequiredError` (402
`free_trial_ended`), `PermissionDeniedError` (403: `endpoint_not_in_plan`, `history_not_in_plan`,
`ip_not_allowed`, …), `NotFoundError` (404), `RateLimitError` (429: `rate_limited`,
`quota_exceeded`), `UnavailableError` (503), `ServerError` (other 5xx), `ConnectionError`,
`TimeoutError`. An aborted call throws a `SportsAPIError` with code `aborted`.

**Retries**: a 503 or a 429 `rate_limited` waits `Retry-After` and tries again (2 retries by
default, `maxRetries`); a quota error never; a connection error or a timeout only on a GET.
Timeout 30 s per attempt (`timeout`). Every option can also be set per call, with an
`AbortSignal`:

```ts
const res = await client.fixtures.get(201331, { timeout: 5_000, maxRetries: 0, signal: AbortSignal.timeout(10_000) });
```

**Quota**: every answer carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`
(your plan's quota period). A 429 error has them as `err.rateLimit`; for successful calls, read
them with `onResponse`:

```ts
import { SportsAPI, rateLimitOf } from '@sportsapiapp/sportsapi';

const metered = new SportsAPI({ onResponse: (res) => console.log(rateLimitOf(res.headers)?.remaining) });
// or, after any call: metered.lastRateLimit
```

**Custom transport**: `fetch` replaces the HTTP client (a proxy, an outbound address, logging, a
test double) and `WebSocket` the stream's socket constructor (the runtime's global one by default;
any WHATWG-style constructor, such as the `ws` package's, fits):

```ts
import { SportsAPI } from '@sportsapiapp/sportsapi';

const logged = new SportsAPI({
  fetch: (url, init) => {
    console.warn(init.method, url);
    return fetch(url, init);
  },
});
```

## Paging

Operations with a `page` parameter have a `…Pages` twin:

```ts
// Arsenal's recent fixtures, five pages at most:
for await (const page of client.teams.fixturesPages(3758, { type: 'recent' }, { maxPages: 5 })) {
  console.log(page.meta.page, page.data.length);
}
```

A list that pages by cursor (`fixtures.list`, `fixtures.summary`) is followed through
`meta.nextCursor` by the same iterator, so a day that changes while you read it repeats or skips
nothing.

The iterator stops when `meta.hasNextPage` is false. If the last page has `meta.truncated`, the list may go
on past the last page the API serves, and `meta.hint` says how to reach the rest.

## WebSocket (Business and Enterprise plans)

```ts
const stream = client.stream(['livescores', 'fixture:201331']);

stream.on('delta', (frame) => console.log(frame.id, frame.changes));
stream.on('error', (err) => console.error(err));

// The merged state, current at any time:
setInterval(() => console.log(stream.fixtures('livescores').length, 'live'), 10_000);

// Or iterate every frame:
for await (const frame of stream) {
  if (frame.type === 'events') console.log(frame.id, frame.changes);
}
stream.close();
```

The stream mints a single-use ticket (your key never goes into a WebSocket URL), subscribes,
asks for a resync when a frame is lost, reconnects with a fresh ticket and replays what it missed
(`lastSeq`). A resync makes the state right again; the lost frames themselves do not come. The
stream keeps every channel's merged state: `fixtures(channel)` for `livescores` /
`sport:` / `league:` / `team:` and `fixture(channel)` for `fixture:{id}` (deltas merged with
`mergePatch`), `race(channel)` for `race:{id}`, `odds(channel)` for `odds:{id}` (merged by
market key, `mergeOdds`) and `tracking(channel)` for `tracking:{id}` (the snapshot plus every
`ball` frame appended, `trackedEvent` added by key and `timelineEvent` upserted or removed by
key in `timeline`, `mergeTracking`). It ends with an
error (`stream.done` rejects) when the key is revoked, the Free trial is over, the plan changes or has
no WebSocket, or the server speaks a newer protocol than this SDK (`protocol_mismatch`: update it).

A resync brings the channel's state up to date, not the skipped frames themselves. When a `snapshot`
comes that no subscribe asked for, read the match's events and statistics over REST again.

After a skipped frame and a lost connection, frames you already received can arrive again, in order. If you count or sum frames, remember the `channel` + `seq` pairs you handled. Do not drop every frame with a `seq` below your highest: the missed frame is one of them.

A connection can die without a close (a laptop's sleep, a switch to another Wi-Fi): the stream drops one that
brought nothing — not even the server's `ping` — for 2.5 heartbeats, and in a browser any connection when the
page comes back `online`, then connects again at once. `stream.reconnect()` does the same on demand. After such a
reconnect, read REST again for what you show — frames sent while it was down are replayed only on plans with
replay, and only within the replay window:

```ts
stream.on('reconnected', ({ downMs }) => void refetchMatch());
// or as options: client.stream(channels, { onReconnected: (downMs) => …, onReconnecting: (attempt, waitMs) => … })
```

```ts
// Enterprise: the tracking channel of a match.
const live = client.stream(['tracking:201331']);
live.on('ball', (f) => console.log(f.frame.at, f.frame.x, f.frame.y));
live.on('trackingStatus', (f) => f.complete && console.log('post-match data in'));
live.on('timelineEvent', (f) => f.op === 'upsert' && console.log(f.event?.type, f.event?.darts?.score));
// later: live.tracking('tracking:201331')?.events, ?.timeline
```

## Methods

<!-- methods:start -->
| Method | Endpoint |
|---|---|
| `client.sports.list()` | `GET /v2/sports` |
| `client.sports.coverage()` | `GET /v2/coverage` |
| `client.key.get()` | `GET /v2/key` |
| `client.livescores.list(params)` | `GET /v2/livescores` |
| `client.livescores.wire(params)` | `GET /v2/livescores/wire` |
| `client.fixtures.list(params)` + `listPages` | `GET /v2/fixtures` |
| `client.fixtures.summary(params)` + `summaryPages` | `GET /v2/fixtures/summary` |
| `client.fixtures.trending(params)` | `GET /v2/fixtures/trending` |
| `client.fixtures.changed(params)` | `GET /v2/fixtures/changed` |
| `client.fixtures.counts(params)` | `GET /v2/fixtures/counts` |
| `client.fixtures.get(id)` | `GET /v2/fixtures/{id}` |
| `client.fixtures.lineups(id)` | `GET /v2/fixtures/{id}/lineups` |
| `client.fixtures.statistics(id)` | `GET /v2/fixtures/{id}/statistics` |
| `client.fixtures.events(id)` | `GET /v2/fixtures/{id}/events` |
| `client.fixtures.h2h(id)` | `GET /v2/fixtures/{id}/h2h` |
| `client.fixtures.managers(id)` | `GET /v2/fixtures/{id}/managers` |
| `client.fixtures.h2hFixtures(id)` | `GET /v2/fixtures/{id}/h2h/fixtures` |
| `client.fixtures.playByPlay(id)` | `GET /v2/fixtures/{id}/play-by-play` |
| `client.fixtures.drives(id)` | `GET /v2/fixtures/{id}/drives` |
| `client.fixtures.bestPlayers(id)` | `GET /v2/fixtures/{id}/best-players` |
| `client.fixtures.momentum(id)` | `GET /v2/fixtures/{id}/momentum` |
| `client.fixtures.winProbability(id)` | `GET /v2/fixtures/{id}/win-probability` |
| `client.fixtures.winProbabilitySource(id)` | `GET /v2/fixtures/{id}/win-probability/source` |
| `client.fixtures.shotmap(id, params)` | `GET /v2/fixtures/{id}/shotmap` |
| `client.fixtures.standings(id, params)` | `GET /v2/fixtures/{id}/standings` |
| `client.fixtures.form(id)` | `GET /v2/fixtures/{id}/form` |
| `client.fixtures.teamForm(id)` | `GET /v2/fixtures/{id}/team-form` |
| `client.fixtures.streaks(id)` | `GET /v2/fixtures/{id}/streaks` |
| `client.fixtures.teamHeatmap(id, params)` | `GET /v2/fixtures/{id}/heatmap` |
| `client.fixtures.heatmap(id, playerId)` | `GET /v2/fixtures/{id}/heatmap/{playerId}` |
| `client.fixtures.playerActions(id, playerId)` | `GET /v2/fixtures/{id}/players/{playerId}/actions` |
| `client.fixtures.series(id)` | `GET /v2/fixtures/{id}/series` |
| `client.fixtures.averagePositions(id)` | `GET /v2/fixtures/{id}/average-positions` |
| `client.fixtures.odds(id)` | `GET /v2/fixtures/{id}/odds` |
| `client.fixtures.winningOdds(id)` | `GET /v2/fixtures/{id}/odds/winning` |
| `client.fixtures.streakOdds(id)` | `GET /v2/fixtures/{id}/odds/streaks` |
| `client.fixtures.points(id)` | `GET /v2/fixtures/{id}/points` |
| `client.fixtures.umpires(id)` | `GET /v2/fixtures/{id}/umpires` |
| `client.fixtures.weather(id)` | `GET /v2/fixtures/{id}/weather` |
| `client.fixtures.games(id)` | `GET /v2/fixtures/{id}/games` |
| `client.fixtures.gameLineups(id, gameId)` | `GET /v2/fixtures/{id}/games/{gameId}/lineups` |
| `client.fixtures.gameBans(id, gameId)` | `GET /v2/fixtures/{id}/games/{gameId}/bans` |
| `client.fixtures.gameStatistics(id, gameId)` | `GET /v2/fixtures/{id}/games/{gameId}/statistics` |
| `client.fixtures.gameRounds(id, gameId)` | `GET /v2/fixtures/{id}/games/{gameId}/rounds` |
| `client.fixtures.scorecard(id)` | `GET /v2/fixtures/{id}/scorecard` |
| `client.fixtures.pitches(id, atBatId)` | `GET /v2/fixtures/{id}/at-bats/{atBatId}/pitches` |
| `client.fixtures.playerOfTheMatch(id)` | `GET /v2/fixtures/{id}/player-of-the-match` |
| `client.fixtures.pointSequence(id)` | `GET /v2/fixtures/{id}/point-sequence` |
| `client.fixtures.currentMeeting(id)` | `GET /v2/fixtures/{id}/current-meeting` |
| `client.fixtures.mainEvents(params)` | `GET /v2/fixtures/main-events` |
| `client.fixtures.highlights(id)` | `GET /v2/fixtures/{id}/highlights` |
| `client.odds.list(params)` | `GET /v2/odds` |
| `client.tracking.get(id)` | `GET /v2/fixtures/{id}/tracking` |
| `client.tracking.ball(id, params)` | `GET /v2/fixtures/{id}/tracking/ball` |
| `client.tracking.spots(id, params)` | `GET /v2/fixtures/{id}/tracking/spots` |
| `client.tracking.rally(id, params)` | `GET /v2/fixtures/{id}/tracking/rally` |
| `client.tracking.events(id, params)` + `eventsPages` | `GET /v2/fixtures/{id}/tracking/events` |
| `client.tracking.timeline(id, params)` | `GET /v2/fixtures/{id}/tracking/timeline` |
| `client.teams.get(id)` | `GET /v2/teams/{id}` |
| `client.teams.fixtures(id, params)` + `fixturesPages` | `GET /v2/teams/{id}/fixtures` |
| `client.teams.squad(id)` | `GET /v2/teams/{id}/squad` |
| `client.teams.depthChart(id)` | `GET /v2/teams/{id}/depth-chart` |
| `client.teams.transfers(id)` | `GET /v2/teams/{id}/transfers` |
| `client.teams.statistics(id, params)` | `GET /v2/teams/{id}/statistics` |
| `client.teams.statisticRanks(id, params)` | `GET /v2/teams/{id}/statistics/ranks` |
| `client.teams.leagues(id)` | `GET /v2/teams/{id}/leagues` |
| `client.teams.trophies(id)` | `GET /v2/teams/{id}/trophies` |
| `client.teams.positionHistory(id, params)` | `GET /v2/teams/{id}/position-history` |
| `client.teams.goalDistribution(id, params)` | `GET /v2/teams/{id}/goal-distribution` |
| `client.teams.yearStatistics(id, params)` | `GET /v2/teams/{id}/year-statistics` |
| `client.teams.grandSlams(id)` | `GET /v2/teams/{id}/grand-slams` |
| `client.teams.raceCareer(id)` | `GET /v2/teams/{id}/race-career` |
| `client.teams.raceSeasons(id)` | `GET /v2/teams/{id}/race-seasons` |
| `client.teams.races(id, params)` | `GET /v2/teams/{id}/races` |
| `client.teams.statisticsSeasons(id)` | `GET /v2/teams/{id}/statistics/seasons` |
| `client.teams.topPlayersSeasons(id)` | `GET /v2/teams/{id}/top-players/seasons` |
| `client.teams.standingsSeasons(id)` | `GET /v2/teams/{id}/standings/seasons` |
| `client.teams.rankings(id)` | `GET /v2/teams/{id}/rankings` |
| `client.teams.topPlayers(id, params)` + `topPlayersPages` | `GET /v2/teams/{id}/top-players` |
| `client.teams.featuredFixture(id)` | `GET /v2/teams/{id}/featured-fixture` |
| `client.teams.videos(id)` | `GET /v2/teams/{id}/videos` |
| `client.teams.performance(id)` | `GET /v2/teams/{id}/performance` |
| `client.teams.featuredPlayers(id)` | `GET /v2/teams/{id}/featured-players` |
| `client.teams.recentLeagues(id)` | `GET /v2/teams/{id}/recent-leagues` |
| `client.teams.careerStatistics(id)` | `GET /v2/teams/{id}/career-statistics` |
| `client.players.shotChart(id, params)` | `GET /v2/players/{id}/shot-chart` |
| `client.players.pitches(id, params)` | `GET /v2/players/{id}/pitches` |
| `client.players.get(id)` | `GET /v2/players/{id}` |
| `client.players.transfers(id)` | `GET /v2/players/{id}/transfers` |
| `client.players.seasons(id)` | `GET /v2/players/{id}/seasons` |
| `client.players.fixtures(id, params)` + `fixturesPages` | `GET /v2/players/{id}/fixtures` |
| `client.players.statistics(id, params)` | `GET /v2/players/{id}/statistics` |
| `client.players.attributes(id)` | `GET /v2/players/{id}/attributes` |
| `client.players.characteristics(id)` | `GET /v2/players/{id}/characteristics` |
| `client.players.nationalTeam(id)` | `GET /v2/players/{id}/national-team` |
| `client.players.statisticsRankings(id, params)` | `GET /v2/players/{id}/statistics/rankings` |
| `client.players.penalties(id, params)` | `GET /v2/players/{id}/penalties` |
| `client.players.heatmap(id, params)` | `GET /v2/players/{id}/heatmap` |
| `client.players.ratings(id, params)` | `GET /v2/players/{id}/ratings` |
| `client.players.career(id)` | `GET /v2/players/{id}/career` |
| `client.players.lastYear(id)` | `GET /v2/players/{id}/last-year` |
| `client.players.videos(id)` | `GET /v2/players/{id}/videos` |
| `client.leagues.shootingZones(id, params)` | `GET /v2/leagues/{id}/shooting-zones` |
| `client.leagues.get(id)` | `GET /v2/leagues/{id}` |
| `client.leagues.seasons(id)` | `GET /v2/leagues/{id}/seasons` |
| `client.leagues.cupTrees(id, params)` | `GET /v2/leagues/{id}/cup-trees` |
| `client.leagues.season(id, seasonId)` | `GET /v2/leagues/{id}/seasons/{seasonId}` |
| `client.leagues.standings(id, params)` | `GET /v2/leagues/{id}/standings` |
| `client.leagues.rounds(id, params)` | `GET /v2/leagues/{id}/rounds` |
| `client.leagues.fixtures(id, params)` + `fixturesPages` | `GET /v2/leagues/{id}/fixtures` |
| `client.leagues.topPlayers(id, params)` + `topPlayersPages` | `GET /v2/leagues/{id}/top-players` |
| `client.leagues.topPerformances(id, params)` | `GET /v2/leagues/{id}/top-performances` |
| `client.leagues.draft(id, params)` | `GET /v2/leagues/{id}/draft` |
| `client.leagues.draftInfo(id, params)` | `GET /v2/leagues/{id}/draft/info` |
| `client.leagues.transfers(id, params)` + `transfersPages` | `GET /v2/leagues/{id}/transfers` |
| `client.leagues.odds(id, params)` | `GET /v2/leagues/{id}/odds` |
| `client.leagues.seasonChampions(id, params)` | `GET /v2/leagues/{id}/season-champions` |
| `client.leagues.awards(id, params)` | `GET /v2/leagues/{id}/awards` |
| `client.leagues.awardTeams(id, params)` | `GET /v2/leagues/{id}/award-teams` |
| `client.leagues.awardTeam(id, teamId)` | `GET /v2/leagues/{id}/award-teams/{teamId}` |
| `client.leagues.groups(id, params)` | `GET /v2/leagues/{id}/groups` |
| `client.leagues.groupFixtures(id, groupId, params)` | `GET /v2/leagues/{id}/groups/{groupId}/fixtures` |
| `client.leagues.venueFixtures(id, venueId, params)` + `venueFixturesPages` | `GET /v2/leagues/{id}/venues/{venueId}/fixtures` |
| `client.leagues.injuries(id)` | `GET /v2/leagues/{id}/injuries` |
| `client.leagues.recentPerformances(id, params)` | `GET /v2/leagues/{id}/top-performances/recent` |
| `client.leagues.topTeams(id, params)` + `topTeamsPages` | `GET /v2/leagues/{id}/top-teams` |
| `client.leagues.list(params)` | `GET /v2/leagues` |
| `client.leagues.popular(params)` | `GET /v2/leagues/popular` |
| `client.leagues.teamOfTheWeekPeriods(id, params)` | `GET /v2/leagues/{id}/team-of-the-week/periods` |
| `client.leagues.teamOfTheWeek(id, params)` | `GET /v2/leagues/{id}/team-of-the-week` |
| `client.leagues.venues(id, params)` | `GET /v2/leagues/{id}/venues` |
| `client.leagues.calendar(id, params)` | `GET /v2/leagues/{id}/calendar` |
| `client.leagues.playerOfTheSeasonHistory(id)` | `GET /v2/leagues/{id}/player-of-the-season/history` |
| `client.leagues.champions(id)` | `GET /v2/leagues/{id}/champions` |
| `client.leagues.teams(id, params)` | `GET /v2/leagues/{id}/teams` |
| `client.leagues.featuredFixtures(id)` | `GET /v2/leagues/{id}/featured-fixtures` |
| `client.leagues.playerOfTheSeason(id, params)` | `GET /v2/leagues/{id}/player-of-the-season` |
| `client.leagues.playerOfTheSeasonRace(id, params)` | `GET /v2/leagues/{id}/player-of-the-season/race` |
| `client.leagues.playerStatistics(id, params)` + `playerStatisticsPages` | `GET /v2/leagues/{id}/player-statistics` |
| `client.transfers.list(params)` + `listPages` | `GET /v2/transfers` |
| `client.rankings.list(params)` | `GET /v2/rankings` |
| `client.rankings.get(type)` | `GET /v2/rankings/{type}` |
| `client.categories.list(params)` | `GET /v2/categories` |
| `client.categories.calendar(params)` | `GET /v2/calendar` |
| `client.venues.get(id)` | `GET /v2/venues/{id}` |
| `client.venues.fixtures(id, params)` + `fixturesPages` | `GET /v2/venues/{id}/fixtures` |
| `client.referees.get(id)` | `GET /v2/referees/{id}` |
| `client.referees.fixtures(id, params)` + `fixturesPages` | `GET /v2/referees/{id}/fixtures` |
| `client.agencies.get(id)` | `GET /v2/agencies/{id}` |
| `client.agencies.players(id)` | `GET /v2/agencies/{id}/players` |
| `client.agencies.transfers(id)` | `GET /v2/agencies/{id}/transfers` |
| `client.agencies.contracts(id)` | `GET /v2/agencies/{id}/contracts` |
| `client.agencies.seasonStats(id, params)` | `GET /v2/agencies/{id}/season-stats` |
| `client.managers.get(id)` | `GET /v2/managers/{id}` |
| `client.managers.fixtures(id, params)` + `fixturesPages` | `GET /v2/managers/{id}/fixtures` |
| `client.search.query(params)` + `queryPages` | `GET /v2/search` |
| `client.races.calendar(params)` | `GET /v2/races/calendar` |
| `client.races.list(params)` | `GET /v2/races` |
| `client.races.get(id)` | `GET /v2/races/{id}` |
| `client.races.sessions(id)` | `GET /v2/races/{id}/sessions` |
| `client.races.results(id, params)` | `GET /v2/races/{id}/results` |
| `client.races.laps(id, params)` | `GET /v2/races/{id}/laps` |
| `client.races.odds(id)` | `GET /v2/races/{id}/odds` |
| `client.series.list(params)` | `GET /v2/series` |
| `client.series.get(id)` | `GET /v2/series/{id}` |
| `client.series.seasons(id)` | `GET /v2/series/{id}/seasons` |
| `client.series.races(id, params)` | `GET /v2/series/{id}/races` |
| `client.series.raceStandings(id, params)` | `GET /v2/series/{id}/standings/races` |
| `client.series.standings(id, params)` | `GET /v2/series/{id}/standings` |
| `client.series.odds(id, params)` | `GET /v2/series/{id}/odds` |
| `client.exports.list()` | `GET /v2/exports` |
| `client.exports.create(params)` | `POST /v2/exports` |
| `client.exports.get(id)` | `GET /v2/exports/{id}` |
| `client.premium.sports()` | `GET /v2/premium-odds/sports` |
| `client.premium.competitions(params)` | `GET /v2/premium-odds/competitions` |
| `client.premium.competition(id)` | `GET /v2/premium-odds/competitions/{id}` |
| `client.premium.events(params)` | `GET /v2/premium-odds/events` |
| `client.premium.liveEvents(params)` | `GET /v2/premium-odds/events/live` |
| `client.premium.event(id)` | `GET /v2/premium-odds/events/{id}` |
| `client.premium.eventMarkets(id, params)` | `GET /v2/premium-odds/events/{id}/markets` |
| `client.premium.eventMarket(id, marketId)` | `GET /v2/premium-odds/events/{id}/markets/{marketId}` |
| `client.premium.eventHistory(id, params)` | `GET /v2/premium-odds/events/{id}/history` |
| `client.premium.eventResult(id)` | `GET /v2/premium-odds/events/{id}/result` |
| `client.premium.fixtureMarkets(id)` | `GET /v2/premium-odds/fixtures/{id}/markets` |
| `client.premium.marketTypes(params)` | `GET /v2/premium-odds/market-types` |
| `client.premium.results(params)` | `GET /v2/premium-odds/results` |
| `client.premium.outrights(params)` | `GET /v2/premium-odds/outrights` |
| `client.premium.outright(id)` | `GET /v2/premium-odds/outrights/{id}` |
| `client.premium.racingMeetings(params)` | `GET /v2/premium-odds/racing/meetings` |
| `client.premium.racingMeeting(id)` | `GET /v2/premium-odds/racing/meetings/{id}` |
| `client.premium.nextRaces(params)` | `GET /v2/premium-odds/racing/races/next` |
| `client.premium.race(id)` | `GET /v2/premium-odds/racing/races/{id}` |
| `client.premium.raceResult(id)` | `GET /v2/premium-odds/racing/races/{id}/result` |
| `client.premium.raceResults(params)` | `GET /v2/premium-odds/racing/results` |
| `client.premium.antepost(params)` | `GET /v2/premium-odds/racing/antepost` |
<!-- methods:end -->

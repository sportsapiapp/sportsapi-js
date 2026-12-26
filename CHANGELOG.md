# Changelog

## 2.13.1 — 2026-12-26

Regenerated from the API contract of 2026-12-25.

- Documentation of 3 types and operations updated.

## 2.13.0 — 2026-12-25

Regenerated from the API contract of 2026-12-25.

- New operations: `GET /v2/key`.
- New field `meta.ignoredParams` in the response of 195 operations.
- New field `meta.truncated` in the response of 18 operations.
- New field `meta.hint` in the response of 18 operations.
- New fields: `FixturePatch.endTime`, `FixturePatch.scheduledEndTime`, `FixturePatch.season`, `FixturePatch.round`, `FixturePatch.stage`, `FixturePatch.tiesInRound`, `FixturePatch.playerOfTheMatch`, `FixturePatch.venue`, `FixturePatch.homeRanking`, `FixturePatch.awayRanking`, `FixturePatch.referee`, `FixturePatch.homeManager`, `FixturePatch.awayManager`, `FixturePatch.surface`, `FixturePatch.toss`, `FixturePatch.umpires`, `FixturePatch.tvUmpire`, `FixturePatch.aggregateWinner`, `FixturePatch.attendance`, `FixturePatch.bonus`, `FixturePatch.awarded`, `RallyPoint.type`, `RallyPoint.player`, `WeatherObservation.code`, `WeatherObservation.daylight`, `CoverageLeague.kind`, `CoverageLeague.path`, `Error.error.reason`, `Error.error.retryAfterSeconds`.
- New types: `RallyPointType`, `KeyType`, `QuotaPeriod`, `KeyQuota`, `KeyTrial`, `KeyWebSocket`, `KeyInfo`.
- Also added: parameter GET /v2/leagues/{id}/fixtures page: maximum 99 → 5999.
- Documentation of 245 types and operations updated.

## 2.12.0 — 2026-12-24

Regenerated from the API contract of 2026-12-24.

- New fields: `ChampionEntry.seriesWins`, `CupBlock.label`, `PremiumPricePoint.marketName`, `PremiumPricePoint.goalNumber`.
- New types: `AgencyHighlightKind: values playerOfTheMatch, playerOfTheSeason`, `PlayerActionType: values touch`, `RaceSessionType: values timeTrial, stageDay, afterStage`, `PitchOutcome: values catcherInterference`.
- Documentation of 21 types and operations updated.
- **Fixed: changes on a live stream could be lost.** If a frame was skipped and the connection dropped moments later, before the client had repaired the gap, the changes in between were missing for good. This affected every version since 1.0.0. Now the client continues from before the gap and the missed changes arrive. Updating is enough, you don't have to change your code. The state the client keeps for you stays right.
- Good to know: after a skipped frame and a lost connection, frames you already received can arrive again, in order. If you count or sum frames, remember the `channel` + `seq` pairs you handled. Do not drop every frame with a `seq` below your highest: the missed frame is one of them.
- Stream: if the server doesn't answer a request for a fresh snapshot, the client asks again after 10 seconds.

## 2.11.0 — 2026-12-23

Regenerated from the API contract of 2026-12-23.

- New fields: `PremiumMarketType.counterparts`.
- New types: `PremiumTypeCounterparts`.
- Documentation of 211 types and operations updated.

## 2.10.0 — 2026-12-22

Regenerated from the API contract of 2026-12-22.

- New fields: `AgencyPlayer.marketValueChange`, `SearchFixture.homeScore`, `SearchFixture.awayScore`, `PremiumEvent.replacedBy`, `PremiumLiveEvent.replacedBy`, `WsPremiumEventState.replacedBy`, `WsPremiumEventRemoved.replacedBy`.
- Documentation of 15 types and operations updated.

## 2.9.0 — 2026-12-21

Regenerated from the API contract of 2026-12-21.

- New fields: `PremiumEvent.sidesSwapped`, `PremiumLiveEvent.sidesSwapped`, `WsPremiumEventState.sidesSwapped`.
- New types: `WsPremiumEventUnlinked`.
- Documentation of 3 types and operations updated.

## 2.8.0 — 2026-12-20

Regenerated from the API contract of 2026-12-21.

- New field `meta.archivedBefore` in the response of one operation.
- New fields: `TimelineEvent.football`, `PremiumMarket.stale`, `PremiumEvent.coverage`, `PremiumLiveEvent.coverage`, `WsPremiumEventState.coverage`.
- New types: `TimelineFootball`, `PremiumCoverage`.
- Also added: parameter GET /v2/fixtures/{id}/tracking/timeline types; parameter GET /v2/premium-odds/events q.
- Documentation of 39 types and operations updated.
- `tracking.timeline` accepts an optional `types` filter (football's state events, since 2026-12-20): `client.tracking.timeline(id, { types: 'matchSituation,possession' })`. The call without params, `timeline(id)` / `timeline(id, options)`, works as before: an operation published without parameters keeps that call form when it gains optional ones (an overload; a second argument holding any request-option key is the options).

## 2.7.0 — 2026-12-20

Regenerated from the API contract of 2026-12-19.

- New fields: `PremiumEvent.stale`, `PremiumEvent.staleSince`, `PremiumLiveEvent.stale`, `PremiumLiveEvent.staleSince`.
- New types: `WsPremiumEventStale`.

## 2.6.0 — 2026-12-19

Regenerated from the API contract of 2026-12-18.

- New operations: `GET /v2/premium-odds/sports`, `GET /v2/premium-odds/competitions`, `GET /v2/premium-odds/competitions/{id}`, `GET /v2/premium-odds/events`, `GET /v2/premium-odds/events/live`, `GET /v2/premium-odds/events/{id}`, `GET /v2/premium-odds/events/{id}/markets`, `GET /v2/premium-odds/events/{id}/markets/{marketId}`, `GET /v2/premium-odds/events/{id}/history`, `GET /v2/premium-odds/events/{id}/result`, `GET /v2/premium-odds/fixtures/{id}/markets`, `GET /v2/premium-odds/market-types`, `GET /v2/premium-odds/results`, `GET /v2/premium-odds/outrights`, `GET /v2/premium-odds/outrights/{id}`, `GET /v2/premium-odds/racing/meetings`, `GET /v2/premium-odds/racing/meetings/{id}`, `GET /v2/premium-odds/racing/races/next`, `GET /v2/premium-odds/racing/races/{id}`, `GET /v2/premium-odds/racing/races/{id}/result`, `GET /v2/premium-odds/racing/results`, `GET /v2/premium-odds/racing/antepost`.
- New types: `WsErrorCode: values entitlement_required, unknown_premium_event`, `PremiumPrice`, `PremiumSelectionStatus`, `PremiumMarketStatus`, `PremiumEventPhase`, `PremiumMarketPhase`, `PremiumSelection`, `PremiumEachWay`, `PremiumMarket`, `PremiumScore`, `PremiumClock`, `PremiumSportRef`, `PremiumCompetitionRef`, `PremiumEvent`, `PremiumSport`, `PremiumCompetition`, `PremiumMarketType`, `PremiumLiveEvent`, `PremiumEventMarkets`, `PremiumLinkedEventsMarkets`, `PremiumFixtureMarkets`, `PremiumPricePoint`, `PremiumSettlement`, `PremiumEventResult`, `PremiumOutright`, `PremiumOutrightRow`, `PremiumRunner`, `PremiumRaceRef`, `PremiumRace`, `PremiumMeeting`, `PremiumRaceResult`, `WsPremiumOddsSnapshot`, `WsPremiumPrice`, `WsPremiumMarket`, `WsPremiumMarketStatus`, `WsPremiumMarketRemoved`, `WsPremiumSelectionRemoved`, `WsPremiumEventState`, `WsPremiumEventAdded`, `WsPremiumEventRemoved`.

## 2.5.0 — 2026-12-18

Regenerated from the API contract of 2026-12-17.

- New field `meta.supportStaff` in the response of one operation.
- New fields: `MatchFormat.scheduledRounds`, `Player.throwingHand: values ambidextrous`, `SquadPlayer.throwingHand: values ambidextrous`.
- New types: `IncidentDetail: values accumulatedPenalty, mistakenIdentity, zeroMinutes, twentyMinutes, twentyFiveMinutes`, `BuildUpAction: values longBall`, `BestPlayerRole: values fielder`, `TennisPointType: values matchPoint`, `RosterStatus: values tenDayContract`, `CompetitionType: values nationalTeam`, `TeamOfTheWeekPeriodKind: values season`, `SeasonStatsType: values qualification`, `OddsMarketKind: values superOver, highestFirstSixOvers, inningsRuns, inningsSixes, nextOverRuns, wicketInNextOver, runsAtNextWicket, winInRound, goesTheDistance`, `PlayByPlayType: values challenge, ejection, penaltyAttemptFailed, twoPointConversion, safety`, `PlayByPlayScoreType: values ownGoal`, `BaseballNotableAction: values caughtStealing, pickOff, wildPitch`, `BattedBallTrajectory: values buntGrounder, buntPopup`, `WsRestored`.
- Also added: parameter GET /v2/teams/{id}/statistics type: values qualification; parameter GET /v2/teams/{id}/statistics/ranks type: values qualification; parameter GET /v2/players/{id}/shot-chart type: values qualification; parameter GET /v2/players/{id}/pitches type: values qualification; parameter GET /v2/leagues/{id}/shooting-zones type: values qualification; parameter GET /v2/players/{id}/statistics type: values qualification; parameter GET /v2/leagues/{id}/top-players type: values qualification; parameter GET /v2/leagues/{id}/top-performances type: values qualification; parameter GET /v2/leagues/{id}/top-teams type: values qualification; parameter GET /v2/players/{id}/statistics/rankings type: values qualification; parameter GET /v2/teams/{id}/top-players type: values qualification.
- Documentation of 14 types and operations updated.
- Stream: a `restored` frame (since 2026-12-16: the source brought back a fixture it had removed) makes a `fixture:{id}` channel, which the `removed` frame left at `null`, ask for a fresh snapshot (`resync`); a list channel gets the fixture back in its `fixture` frame.

## 2.4.0 — 2026-12-16

Regenerated from the API contract of 2026-12-16.

- New fields: `Fixture.scoutScore`, `TeamOfTheWeekPeriod.secondLeg`, `PlayerFixture.scoutScore`, `OddsChoice.refs`, `OddsMarket.refs`, `Odds.providerRefs`, `LeagueOddsChoice.refs`.
- New types: `ScoutScoreSide`, `ScoutScore`, `ScoutScoreEntry`, `OddsSelectionRef`, `OddsChoiceRefs`, `OddsMarketRef`, `OddsMarketRefs`, `OddsEventRef`, `OddsProviderRefs`, `WsScoutSnapshot`, `WsScoutScore`.
- Documentation of 7 types and operations updated.
- Stream: the Enterprise channels `scoutScores` and `scoutScore:{id}` (since 2026-12-16) are held as one entry per fixture, read with `stream.scoutScores(channel)`: a `scoutSnapshot` frame (their state, after a `subscribed` frame carrying the seq) replaces the set, each `scoutScore` frame replaces its fixture's entry, `null` drops it. The fastest available score from the live scout feed; may rarely be corrected (about 0.3 % of points); the canonical score fields remain authoritative.

## 2.3.0 — 2026-12-15

Regenerated from the API contract of 2026-12-15.

- New operations: `GET /v2/series/{id}/odds`.
- New field `meta.source` in the response of one operation.
- New field `meta.fixtures` in the response of one operation.
- New field `meta.teamFixtures` in the response of one operation.
- New field `meta.teamFixturesWithLineups` in the response of one operation.
- New field `meta.partial` in the response of one operation.
- New fields: `Fixture.abandonedAtSource`, `AgencyFeaturedPlayer.highlight`, `ManagerProfile.teams`, `PlayerFixture.abandonedAtSource`, `TimelineEvent.iceHockey`.
- New types: `RaceOddsMarketKind: values champion, championConstructor`, `AgencyHighlightKind`, `AgencyPlayerHighlight`, `SeriesOdds`, `TimelineIceHockey`.
- Documentation of 15 types and operations updated.

## 2.2.0 — 2026-12-14

Regenerated from the API contract of 2026-12-14.

- New field `meta.removed` in the response of one operation.
- New fields: `TeamRef.gender`, `TeamRef.national`, `TeamRef.country`, `Fixture.fightState`, `FixturePatch.fightState`, `Points.lastPointWinner`, `Points.serving`, `MotorsportDriverRef.gender`, `MotorsportDriverRef.national`, `MotorsportDriverRef.country`, `PlayerFixture.fightState`.
- New types: `LiveWireKind: values removed`, `InjuryStatus: values nonFootballInjury`, `SeasonStatsType: values top16`, `FightStateKind`, `FightState`, `FixtureRemovedReason`, `RemovedFixture`, `WsRemoved`.
- Also added: parameter GET /v2/livescores sport: values beach-volley; parameter GET /v2/livescores/wire sport: values beach-volley; parameter GET /v2/fixtures sport: values beach-volley; parameter GET /v2/fixtures/summary sport: values beach-volley; parameter GET /v2/fixtures/trending sport: values beach-volley; parameter GET /v2/fixtures/changed sport: values beach-volley; parameter GET /v2/fixtures/counts sport: values beach-volley; parameter GET /v2/odds sport: values beach-volley; parameter GET /v2/teams/{id}/statistics type: values top16; parameter GET /v2/teams/{id}/statistics/ranks type: values top16; parameter GET /v2/players/{id}/shot-chart type: values top16; parameter GET /v2/players/{id}/pitches type: values top16; parameter GET /v2/leagues/{id}/shooting-zones type: values top16; parameter GET /v2/players/{id}/statistics type: values top16; parameter GET /v2/leagues/{id}/top-players type: values top16; parameter GET /v2/leagues/{id}/top-performances type: values top16; parameter GET /v2/leagues/{id}/top-teams type: values top16; parameter GET /v2/rankings sport: values beach-volley; parameter GET /v2/categories sport: values beach-volley; parameter GET /v2/leagues sport: values beach-volley; parameter GET /v2/leagues/popular sport: values beach-volley; parameter GET /v2/venues/{id}/fixtures sport: values beach-volley; parameter GET /v2/players/{id}/statistics/rankings type: values top16; parameter GET /v2/teams/{id}/top-players type: values top16.
- Documentation of 8 types and operations updated.

## 2.1.0 — 2026-12-13

Regenerated from the API contract of 2026-12-13.

- New fields: `CalendarTournament.hostCity`, `CalendarTournament.drawSize`, `RankingRow.totalTeams`, `RankingRow.playingTeams`, `TrackedPlayer.firstName`, `TrackedPlayer.lastName`, `TrackedEvent.pointFlags`.
- New types: `IncidentDetail: values penaltyTry`, `TennisChances`, `TennisPointFlags`, `WsPointByPoint`.
- Documentation of 3 types and operations updated.

## 2.0.0 — 2026-12-12

Regenerated from the API contract of 2026-12-12.

- New operations: `GET /v2/fixtures/changed`, `GET /v2/fixtures/{id}/tracking/spots`, `GET /v2/fixtures/{id}/tracking/rally`, `GET /v2/players/{id}/pitches`.
- New field `meta.media` in the response of 168 operations.
- New fields: `ScoreSide.unplayedPeriods`, `MatchFormat.gameAdvantage`, `MatchFormat.periodScores`, `Fixture.updatedAt`, `Fixture.scheduledEndTime`, `Fixture.homePlaceholder`, `Fixture.awayPlaceholder`, `ScoreSidePatch.unplayedPeriods`, `MissingPlayer.injuryStatus`, `WeatherObservation.precipitationMm`, `FixtureSummary.homePlaceholder`, `FixtureSummary.awayPlaceholder`, `StandingsRow.expectedGoals`, `StandingsRow.expectedGoalsAgainst`, `SearchFixture.homePlaceholder`, `SearchFixture.awayPlaceholder`, `PlayerFixture.updatedAt`, `PlayerFixture.scheduledEndTime`, `PlayerFixture.homePlaceholder`, `PlayerFixture.awayPlaceholder`, `PlayerStatRanking.perSetRank`, `Circuit.trackType`, `Circuit.banking`, `Circuit.frontstretchMeters`, `Circuit.backstretchMeters`, `RaceSessionPart.winner`, `RaceSessionStats.distanceCompletedMeters`, `RaceSession.rallyDay`, `RaceSession.raceFormat`, `RaceSummary.hasTeamResults`, `Race.hasTeamResults`, `TeamRanking.year`, `TrackingSummary.scoutSpots`, `TrackingSummary.rallyEvents`, `BallFrame.side`, `TrackedEvent.fault`, `TimelineEvent.playerId`, `TimelineEvent.freeThrow`, `TimelineEvent.basketball`, `TrackingSnapshot.spots`, `TrackingSnapshot.rally`.
- New types: `IncidentDetail: values fourPoints`, `BuildUpAction: values cornerKick`, `InjuryStatus: values physicallyUnableToPerform`, `EsportsPeriodScores`, `EsportsStartingSide`, `MotorsportDriverRef`, `OvalTrackType`, `Weekday`, `RaceFormat`, `SeasonPitch`, `SeasonPitches`, `ScoutSpot`, `ScoutSpots`, `RallyBall`, `RallyPlayer`, `RallyEventType`, `RallyEvent`, `TennisFault`, `TimelineFreeThrow`, `BasketballRebound`, `BasketballReviewOutcome`, `TimelineBasketball`, `WsGames`, `WsScoutSpots`, `RallyOp`, `WsRallyEvent`.
- **Changed:** field EsportsGame.homeStartingSide: type changed; field MotorsportInfo.drivers: type changed.
- Documentation of 14 types and operations updated.

**Breaking** (compile-time, for typed code):
- `EsportsGame.homeStartingSide` is now `EsportsStartingSide | null` (was `CsSide | null`): besides `ct` and `t` it can be `radiant` or `dire` (a Dota 2 game's side). Migration: handle the two new values (or a default branch) wherever you switch on it, and type variables that hold it as `EsportsStartingSide`.
- `MotorsportInfo.drivers` is now `MotorsportDriverRef[]` (was `TeamRef[]`); `MotorsportDriverRef` is `TeamRef` plus `racingNumber: number | null`. Migration: code that only reads the array needs nothing; annotate variables or parameters that hold it as `MotorsportDriverRef[]`.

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

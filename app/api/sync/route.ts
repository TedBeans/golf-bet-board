import { NextResponse } from "next/server";
import { redis, BETS_KEY, MAPPING_KEY, SYNC_LOCK_KEY, ARCHIVE_KEY, PARLAYS_KEY, PARLAY_ARCHIVE_KEY, DG_CUTLINE_KEY } from "../../../lib/redis";
import { Bet } from "../../../lib/seed";
import { Mapping } from "../../../lib/mapping";
import { Parlay, resolveLegStatuses, deriveParlayStatus } from "../../../lib/parlay";
import { fetchPgaLeaderboard, fetchPlayerScorecardStats, fetchPlayerHoleScores, fetchPgaTeeTimes, extractPgaTeeTimes, PgaTeeTimeRow } from "../../../lib/pgatour";
import { extractPlayers, findPlayerMatch, findLeader, findRound1Leaders, Round1LeaderInfo, PgaPlayerRow } from "../../../lib/pgaMatch";
import { fetchGolfChannelModel, loadGcHoleScores, GcNameStore } from "../../../lib/golfChannel";
import { extractScorecardStats, roundNumberFromLabel, computeSegmentStats, computeFullRoundStats, computeHoleScore } from "../../../lib/pgaScorecard";
import { fetchOpenLeaderboard, fetchOpenStatistics } from "../../../lib/theopen";
import { extractOpenPlayers, findOpenPlayerMatch, findOpenLeader, computeOpenStats, computeOpenGirFairways, OpenPlayerRow } from "../../../lib/openMatch";
import { parseBetType, autoGradeStatus, timeToMinutes, gradeMakeCut } from "../../../lib/betLogic";
import { fetchDataGolfData, findDataGolfPlayerMatch, DataGolfPlayerRow } from "../../../lib/datagolf";
import { computePositions, PositionEntry } from "../../../lib/positions";
import { nowInCentral } from "../../../lib/centralTime";
import { normalizeName } from "../../../lib/nameNorm";
import { noCacheJson } from "../../../lib/noCacheJson";
import { recordCompletedRounds, computeLowRoundStanding, getRoundScoreHistory, inferCurrentRound, RoundScoreHistory } from "../../../lib/roundScores";
import {
  fetchDgEuroLiveModel, dgEuroRoundResult, findDgEuroPlayerMatch, computeDgEuroRoundStats,
  dgEuroRoundsPlayed, findDgEuroLeader, computeDgEuroHoleScore, getDgEuroCurrentRoundStat, convertDgEuroTeeTime, DgEuroLiveModel,
  diagnoseDgEuroRoundStatsGap,
} from "../../../lib/dgEuroLiveModel";

const SYNC_LOCK_MS = 45000;

// No searchParams/cookies/headers used here, which means Next.js could
// otherwise treat this as a static candidate and Vercel's edge could cache
// the response - exactly the kind of silent staleness that's invisible
// until you compare two fetches mid-round and get different answers for
// the same URL. Force it dynamic and uncacheable at every layer: this is
// the actual grading engine, not just a debug route.
import { gcEventIdFor } from "../../../lib/gcEventIds";

// Tournaments switched to Golf Channel without touching the mapping. An
// explicit mapping gcEventId always wins; otherwise a tournament in this set
// uses the id from lib/gcEventIds.ts. Widen the set once the Golf Channel vs
// DataGolf compare is happy.
const GC_DEFAULT_ON = new Set<string>(["Nedbank Golf Challenge in honour of Gary Player"]);
function resolveGcEventId(tm: { dataSource?: string; gcEventId?: string } | undefined, name: string): string | undefined {
  if (tm?.dataSource !== "dpwt") return undefined;
  if (tm.gcEventId) return tm.gcEventId;
  if (!GC_DEFAULT_ON.has(name)) return undefined;
  return gcEventIdFor(name) ?? undefined;
}

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// Triggered by the browser (not a server cron - see README) roughly once a
// minute while the board is open. No passcode required: this route only
// recomputes values from the tournament mapping already saved server-side,
// it can't accept arbitrary bet data from the caller.
//
// Because every open tab triggers its own sync call, a friend group with
// many tabs open at once could otherwise multiply real PGA Tour requests.
// This lock collapses all of that into one shared fetch per ~45s window,
// regardless of how many people are watching.
export async function GET() {
  const now = Date.now();
  const lastSync = await redis.get<number>(SYNC_LOCK_KEY);
  if (lastSync && now - lastSync < SYNC_LOCK_MS) {
    return noCacheJson({ ok: true, updated: 0, errors: [], skipped: true });
  }
  await redis.set(SYNC_LOCK_KEY, now);

  const [bets, mapping, archivedBetsForStartCheck] = await Promise.all([
    redis.get<Bet[]>(BETS_KEY),
    redis.get<Mapping>(MAPPING_KEY),
    redis.get<Bet[]>(ARCHIVE_KEY),
  ]);

  if (!bets || !mapping) {
    return noCacheJson({ ok: true, updated: 0, errors: ["Nothing to sync yet"] });
  }

  // Auto-fill tee times for any regular bet loaded without one (the paste
  // format's TIME prefix is now optional). Runs once per sync pass; at
  // most one fetch per tournament+round that actually has a missing time.
  // PGA-sourced tournaments only - The Open uses its own feed.
  const teeTimeCache = new Map<string, PgaTeeTimeRow[]>();
  const dgEuroModelsForTeeTimes = new Map<string, DgEuroLiveModel | null>();
  let teeTimesChanged = false;
  function normTT(s: string): string {
    return normalizeName(s).replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  }
  function matchTeeTime(name: string, rows: PgaTeeTimeRow[]): PgaTeeTimeRow | null {
    const t = normTT(name);
    let m = rows.find(r => normTT(r.displayName) === t);
    if (m) return m;
    const tLast = t.split(" ").pop()!;
    const byLast = rows.filter(r => normTT(r.lastName) === tLast);
    if (byLast.length === 1) return byLast[0];
    m = rows.find(r => normTT(r.displayName).startsWith(t) || t.startsWith(normTT(r.displayName)));
    if (m) return m;
    return rows.find(r => normTT(r.displayName).includes(t) || t.includes(normTT(r.displayName))) || null;
  }
  for (const b of bets) {
    const tm = mapping.tournaments?.[b.t];
    // A bet that already has a time is normally left alone, except a Golf
    // Channel bet with no tee instant yet: its time was filled earlier (by
    // hand or from DataGolf) and gets replaced by the exact one so promotion
    // can compare real instants.
    const needsTeeInstant = !!b.time && !b.teeAt && !!resolveGcEventId(tm, b.t);
    if (b.personal || (b.time && !needsTeeInstant)) continue;
    if (tm?.dataSource === "dpwt") {
      const teeGcId = resolveGcEventId(tm, b.t);
      const teeKey = teeGcId ? `gc:${teeGcId}` : "datagolf";
      if (!dgEuroModelsForTeeTimes.has(teeKey)) {
        let m: DgEuroLiveModel | null = null;
        try {
          if (teeGcId) {
            const gc = await fetchGolfChannelModel(teeGcId, gcNameStore(teeGcId));
            if (gc.players.length > 0) m = gc;
          }
        } catch { /* fall through to DataGolf */ }
        if (!m) {
          try { m = await fetchDgEuroLiveModel(); } catch { m = null; }
        }
        dgEuroModelsForTeeTimes.set(teeKey, m);
      }
      const teeModel = dgEuroModelsForTeeTimes.get(teeKey);
      if (!teeModel) continue;
      const match = findDgEuroPlayerMatch(b.player, teeModel.players);
      if (!match) continue;
      const betRoundNum = roundNumberFromLabel(b.r);
      // Golf Channel gives an absolute UTC tee time for every round, so it
      // doesn't need the current-round check or the AM/PM guess below.
      const iso = betRoundNum ? match.teeTimesIso?.[String(betRoundNum)] : undefined;
      if (iso) {
        const t = new Date(iso);
        if (!isNaN(t.getTime())) {
          b.time = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit", hour12: true }).format(t);
          b.teeAt = t.toISOString();
          teeTimesChanged = true;
        }
        continue;
      }
      if (needsTeeInstant) continue; // keep the existing time rather than swap in a lesser source
      if (!match.teetime) continue;
      // match.teetime is whatever round the blob's own row for this
      // player currently shows (match.round), not necessarily the round
      // this specific bet is for - if DataGolf hasn't rolled the player's
      // row over to the new round yet (e.g. round 2 hasn't posted for
      // them, or sync ran in the gap before it did), match.round would
      // still be 1 while this bet is for round 2, and applying it without
      // this check would silently attach a leftover round-1 time to a
      // round-2 bet. Only fill when they agree - otherwise leave it
      // blank and let a later sync pass pick it up once the blob catches
      // up to the right round.
      if (match.round !== betRoundNum) continue;
      const central = convertDgEuroTeeTime(match.teetime, teeModel.eventFlag);
      if (central) {
        b.time = central;
        teeTimesChanged = true;
      }
      continue;
    }
    if (!tm?.pgaId || tm.dataSource === "theopen") continue;
    const roundNum = parseInt((b.r || "").match(/(\d+)/)?.[1] || "0", 10);
    if (!roundNum) continue;
    const key = `${tm.pgaId}:${roundNum}`;
    if (!teeTimeCache.has(key)) {
      try {
        const payload = await fetchPgaTeeTimes(tm.pgaId);
        teeTimeCache.set(key, extractPgaTeeTimes(payload, roundNum));
      } catch { teeTimeCache.set(key, []); }
    }
    const match = matchTeeTime(b.player, teeTimeCache.get(key) || []);
    if (match) {
      b.time = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(match.teeTimeMs));
      teeTimesChanged = true;
    }
  }
  if (teeTimesChanged) await redis.set(BETS_KEY, bets);

  const errors: string[] = [];
  const leaderboardCache = new Map<string, PgaPlayerRow[]>();
  const scorecardCache = new Map<string, any>();
  let openPlayersCache: OpenPlayerRow[] | null = null;
  // Lazily fetched - only GIR bets need the statistics feed at all, so
  // there's no reason to fetch it on every sync pass for tournaments/bets
  // that never touch it.
  let openStatsCache: any | null = null;
  // Lazily fetched, at most once per sync pass, regardless of how many
  // personal MAKE_CUT bets need it. undefined = not attempted yet this
  // pass; null = attempted and failed (page structure changed, request
  // blocked, etc - treated as "no data available" for the rest of this
  // pass rather than retried per-bet). Purely informational context
  // alongside gradeMakeCut's own hit/miss logic below - a failure here
  // never blocks or affects actual grading.
  let dataGolfCache: DataGolfPlayerRow[] | null | undefined = undefined;
  async function getDataGolfCutProb(playerName: string): Promise<number | null> {
    if (dataGolfCache === undefined) {
      try {
        const data = await fetchDataGolfData();
        dataGolfCache = data.players;
        // Persisted separately from the in-memory cache so /api/parlays can
        // serve the last-known distribution even between sync passes - a
        // fetch failure just leaves the previously-cached value in place
        // rather than wiping it out (same "fail silently, keep last good
        // value" approach as dgCutProb on individual bets). Stamped with
        // when it was fetched so a stale value (e.g. still sitting here
        // from a tournament that already finished, since datagolf.com's
        // live-model page doesn't rotate to the next event on any
        // predictable schedule we can rely on) can be told apart from a
        // genuinely current one - see the freshness check in
        // /api/parlays/route.ts.
        if (data.cutlineProbs.length > 0) {
          await redis.set(DG_CUTLINE_KEY, { cutlineProbs: data.cutlineProbs, fetchedAt: new Date().toISOString() });
        }
      } catch {
        dataGolfCache = null;
      }
    }
    if (!dataGolfCache) return null;
    const match = findDataGolfPlayerMatch(playerName, dataGolfCache);
    return match ? match.cutProb : null;
  }
  // DP World Tour full-field data, scraped from DataGolf's own live-model
  // page rather than europeantour.com (Akamai-blocked - see lib/dpwt.ts).
  // Fetched at most once per sync pass regardless of how many DPWT bets
  // need it. undefined = not attempted yet this pass; null = attempted and
  // failed - treated as "nothing available this pass" for every DPWT bet,
  // same fail-silent approach as dataGolfCache above, never blocking a
  // sync pass over one tournament's data source being briefly unavailable.
  // Keyed per data source: "datagolf" for the usual DataGolf scrape, or
  // "gc:<eventId>" for a tournament mapped to Golf Channel (gcEventId).
  const dgEuroCaches = new Map<string, DgEuroLiveModel | null>();
  function gcNameStore(eventId: string): GcNameStore {
    const key = `golf-bet-board:gc-names:${eventId}`;
    return {
      load: async () => ((await redis.get(key)) as Record<string, { first: string; last: string }> | null) ?? {},
      save: async (names) => { await redis.set(key, names); },
    };
  }
  // Golf Channel serves leaderboard-level data for the whole field in one
  // call, but hole-by-hole scorecards one player-round at a time - so only
  // fetch those for players actually in an open bet, for the round that bet
  // is on. Everything else (positions, totals, per-round scores) comes from
  // the leaderboard rows.
  async function buildGolfChannelModel(eventId: string): Promise<DgEuroLiveModel> {
    const model = await fetchGolfChannelModel(eventId, gcNameStore(eventId));
    const requests: { playerNum: string; round: number }[] = [];
    for (const b of bets) {
      if (b.status === "hit" || b.status === "miss" || b.status === "pending") continue;
      if (resolveGcEventId(mapping.tournaments?.[b.t], b.t) !== eventId) continue;
      const round = roundNumberFromLabel(b.r);
      if (!round) continue;
      const row = findDgEuroPlayerMatch(b.player, model.players);
      if (row) requests.push({ playerNum: row.playerNum, round });
    }
    await loadGcHoleScores(model, requests);
    return model;
  }
  async function getDgEuroModel(tournamentName: string): Promise<DgEuroLiveModel | null> {
    const gcEventId = resolveGcEventId(mapping.tournaments?.[tournamentName], tournamentName);
    const key = gcEventId ? `gc:${gcEventId}` : "datagolf";
    if (!dgEuroCaches.has(key)) {
      let m: DgEuroLiveModel | null = null;
      if (gcEventId) {
        // Golf Channel first; an error or an empty leaderboard falls back to
        // DataGolf for this pass so cards never go blank.
        try {
          const gc = await buildGolfChannelModel(gcEventId);
          if (gc.players.length > 0) m = gc;
        } catch { /* fall back below */ }
      }
      if (!m) {
        try { m = await fetchDgEuroLiveModel(); } catch { m = null; }
      }
      dgEuroCaches.set(key, m);
    }
    return dgEuroCaches.get(key) ?? null;
  }
  // Matches getPgaRoundStat/getOpenRoundStat's exact contract - {id, thru,
  // scoreToPar} | null, roundNum null meaning tournament-cumulative. "id"
  // here is the DataGolf player_num (not dg_id), since that's the key
  // needed to look this same player back up in playerScores/scorecard.
  function getDpwtRoundStat(model: DgEuroLiveModel, playerName: string, roundNum: number | null) {
    const row = findDgEuroPlayerMatch(playerName, model.players);
    if (!row) return null;
    if (roundNum === null) {
      // Tournament cumulative view - matches getPgaRoundStat's own
      // convention exactly: trust the leaderboard's own cumulative total
      // (row.currentScore) directly rather than recomputing it from
      // hole-by-hole data, which a real case showed can lag behind it
      // during live play (see getDgEuroCurrentRoundStat's header comment
      // for the full story). Thru uses the leaderboard's own current-round
      // thru directly too - a previous version tried summing finalized
      // holes across every round via hole-by-hole data, but that depended
      // on player_scores retaining every prior round, which a real case
      // (round 4, rounds 1-3 no longer present) proved isn't reliable.
      const thru = typeof row.thru === "number" ? row.thru : row.thru === "F" ? 18 : null;
      return { id: row.playerNum, thru, scoreToPar: row.currentScore };
    }
    const stats = getDgEuroCurrentRoundStat(model, row, roundNum);
    return { id: row.playerNum, thru: stats.thru, scoreToPar: stats.scoreToPar };
  }
  // Field-wide position rankings for personal Winner/Top N bets - computed
  // once per tournament per sync pass (several personal bets often share
  // the same tournament), not once per bet.
  const positionsCache = new Map<string, Map<string, string>>();
  // undefined = not computed yet this sync pass, null = computed but not
  // settled yet (still mid-Round-1 somewhere in the field)
  const r1LeaderCache = new Map<string, Round1LeaderInfo | undefined>();
  let updatedCount = 0;
  const { dateStr: todayCentral, minutes: nowMinutes, dateTimeStr: nowCentralDT } = nowInCentral();

  // Shared round-stat lookups for personal plays (Make Cut, H2H) - both
  // return a specific round's thru/score-to-par (or the tournament-wide
  // cumulative total when roundNum is null), regardless of which round is
  // "currently active" tournament-wide, unlike a leaderboard row's own
  // score/thru fields. theopen.com already has this per hole in the cached
  // leaderboard payload; PGA Tour needs the same hole-by-hole fetch the
  // Front 9/Back 9 branch below already uses, cached the same way.
  async function getOpenRoundStat(openPlayers: OpenPlayerRow[], playerName: string, roundNum: number | null) {
    const row = findOpenPlayerMatch(playerName, openPlayers);
    if (!row) return null;
    if (roundNum === null) {
      const agg = computeOpenStats(row, null);
      return { id: row.id, thru: agg.holesPlayed || null, scoreToPar: agg.holesPlayed > 0 ? agg.totalToPar : null };
    }
    const r = computeOpenStats(row, roundNum);
    return { id: row.id, thru: r.thru, scoreToPar: r.scoreToPar };
  }

  // DPWT equivalent of findRound1Leaders (lib/pgaMatch.ts) - same logic,
  // same accepted risk (a player who hasn't teed off round 1 at all yet is
  // indistinguishable here from one who genuinely has no round-1 data, so
  // this can't rule them out either - same known limitation as the PGA
  // version). Only difference: uses this module's own hole-by-hole round
  // stats instead of the PGA leaderboard's total===score trick, since
  // DataGolf's blob doesn't need that trick - it labels each row with
  // which round it's for directly.
  function findDgEuroRound1Leaders(model: DgEuroLiveModel): Round1LeaderInfo {
    const round1Rows = model.players
      .map((p) => ({ p, stats: dgEuroRoundResult(model, p.playerNum, 1) }))
      .filter((x): x is { p: typeof x.p; stats: NonNullable<typeof x.stats> } => x.stats !== null);
    if (round1Rows.length === 0) return null;

    const stillMidRound = round1Rows.some((x) => x.stats.thru < 18);
    if (stillMidRound) return null;

    const finished = round1Rows.filter((x) => x.stats.thru === 18);
    if (finished.length === 0) return null;
    const minScore = Math.min(...finished.map((x) => x.stats.scoreToPar));
    const tied = finished.filter((x) => x.stats.scoreToPar === minScore);
    return { tiedIds: new Set(tied.map((x) => x.p.playerNum)), divisor: tied.length, minScore };
  }

  // DPWT Lowest Round doesn't use Redis persistence the way PGA Tour's
  // does (see lib/roundScores.ts) - this was originally built on the
  // assumption that DataGolf's blob retains full hole-by-hole detail for
  // every round played, not just the current one. A real case has since
  // shown that assumption is false: by round 4 of a tournament, rounds
  // 1-3 had no hole data left in player_scores at all (see
  // getDgEuroCurrentRoundStat's header comment for the full story this
  // surfaced). In practice this means Lowest Round tracking here can only
  // reliably see whichever round(s) still happen to be present in
  // player_scores at sync time - a known, currently-accepted limitation,
  // not a bug to silently paper over. Still gates on thru===18 (fully
  // completed) before recording a round, same as the PGA Tour version.
  function dgEuroToRoundScoreHistory(model: DgEuroLiveModel): RoundScoreHistory {
    const history: RoundScoreHistory = {};
    for (const p of model.players) {
      const rounds = model.roundSummary?.[p.playerNum]
        ? Object.keys(model.roundSummary[p.playerNum]).map((k) => parseInt(k, 10)).sort((a, b) => a - b)
        : dgEuroRoundsPlayed(model, p.playerNum);
      for (const r of rounds) {
        const stats = dgEuroRoundResult(model, p.playerNum, r);
        if (stats && stats.thru === 18) {
          const key = String(r);
          if (!history[key]) history[key] = [];
          history[key].push({ playerId: p.playerNum, name: p.displayName, score: stats.scoreToPar });
        }
      }
    }
    return history;
  }

  async function getPgaRoundStat(tournamentId: string, pgaPlayers: PgaPlayerRow[], playerName: string, roundNum: number | null) {
    const row = findPlayerMatch(playerName, pgaPlayers);
    if (!row) return null;
    if (roundNum === null) {
      // Tournament cumulative view: total score and total holes completed
      // across all rounds played so far. row.total is the cumulative
      // tournament score. For thru: fetch the hole-by-hole data and sum
      // finalized holes across all rounds so we get e.g. 36 after R2
      // rather than null (which is what the leaderboard returns once a
      // round is complete and the player hasn't started the next one).
      const key = `holes:${tournamentId}:${row.id}`;
      let holeJson = scorecardCache.get(key);
      if (holeJson === undefined) {
        try {
          holeJson = await fetchPlayerHoleScores(tournamentId, row.id);
        } catch {
          holeJson = null;
        }
        scorecardCache.set(key, holeJson);
      }
      let totalThru: number | null = null;
      if (holeJson) {
        // Same structure computeFullRoundStats uses: roundScores[].firstNine.holes + secondNine.holes
        const rounds: any[] = holeJson?.roundScores || [];
        let count = 0;
        for (const r of rounds) {
          const allHoles = [...(r.firstNine?.holes || []), ...(r.secondNine?.holes || [])];
          count += allHoles.filter((h: any) => h.score && h.score !== "-").length;
        }
        if (count > 0) totalThru = count;
      }
      return { id: row.id, thru: totalThru ?? row.thru, scoreToPar: row.total };
    }
    const key = `holes:${tournamentId}:${row.id}`;
    let holeJson = scorecardCache.get(key);
    if (holeJson === undefined) {
      try {
        holeJson = await fetchPlayerHoleScores(tournamentId, row.id);
      } catch {
        holeJson = null;
      }
      scorecardCache.set(key, holeJson);
    }
    if (!holeJson) return { id: row.id, thru: null as number | null, scoreToPar: null as number | null };
    const stats = computeFullRoundStats(holeJson, roundNum);
    return { id: row.id, thru: stats?.thru ?? null, scoreToPar: stats?.scoreToPar ?? null };
  }

  // Auto-lift any suspension whose resume time has already passed, so both
  // the overlay and the fetch-blocking clear on their own.
  let mappingChanged = false;
  for (const key of Object.keys(mapping.tournaments)) {
    const tm = mapping.tournaments[key];
    if (tm.suspendedType && tm.suspendedType !== "none" && tm.suspendedUntil && nowCentralDT >= tm.suspendedUntil) {
      tm.suspendedType = "none";
      mappingChanged = true;
    }
  }
  if (mappingChanged) {
    await redis.set(MAPPING_KEY, mapping);
  }

  // Bets loaded before the recap feature existed have no loadedDate at all.
  // Backfill with today's Central date now, while they're still live, so
  // that whenever they do finish (even after midnight, like a suspended
  // round) they archive under the day they were actually played, not
  // whatever day happens to be current when they finally resolve.
  let loadedDateBackfilled = false;
  for (const bet of bets) {
    if (!bet.loadedDate) {
      bet.loadedDate = todayCentral;
      loadedDateBackfilled = true;
    }
  }

  for (const bet of bets) {
    if (bet.autoEnabled === false) continue;

    // Auto-promote TBD -> IN PROGRESS once its scheduled tee time (Central)
    // arrives - this is what actually opens the door to fetching for it.
    if (!bet.personal && bet.status === "pending") {
      const teeMinutes = timeToMinutes(bet.time);
      const dateReached = !bet.loadedDate || todayCentral >= bet.loadedDate;
      // With a real tee instant (Golf Channel) compare instants, not times of
      // day: a 12:44 AM Central tee time is tomorrow, and a bare time-of-day
      // check would call it already passed at 9 PM tonight.
      const teed = bet.teeAt ? Date.now() >= new Date(bet.teeAt).getTime() : dateReached && nowMinutes >= teeMinutes;
      if (teed) {
        bet.status = "live";
        updatedCount += 1;
      }
    }

    // Personal plays have no single tee time of their own - instead, they
    // promote the moment any REGULAR bet for the same tournament has
    // itself already gone live (or further, hit/miss) this sync pass,
    // which only happens once that bet's own tee time has actually passed.
    // Until then they stay TBD and are skipped below (no fetch wasted on a
    // tournament that hasn't teed off yet). This deliberately checks the
    // other bets already in this array rather than tracking a separate
    // "tournament start time" field - the tee times you paste in every
    // night already are that signal.
    //
    // This also self-corrects the other direction: a personal bet already
    // sitting at "live" (from before this gate existed, or from manually
    // clicking IN PROGRESS) gets reset to TBD if the tournament genuinely
    // hasn't started yet. "Started" checks both the live bets array and
    // the archive - a tournament's Round 1 bets get archived once Round 1
    // wraps, and Round 2's bets often aren't pasted in yet for a while
    // after that, so checking live bets alone would make it look like the
    // tournament "hadn't started" and wrongly flip Make Cut/Top N plays
    // back to TBD mid-tournament. Never touches a bet you've already
    // settled by hand (hit/miss), only pending/live.
    if (bet.personal && (bet.status === "pending" || bet.status === "live")) {
      const started = bets.some((b) => b.t === bet.t && !b.personal && b.status !== "pending")
        || (archivedBetsForStartCheck || []).some((b) => b.t === bet.t && !b.personal);
      if (started && bet.status === "pending") {
        bet.status = "live";
        updatedCount += 1;
      } else if (!started && bet.status === "live" && !bet.personalManualLive) {
        bet.status = "pending";
        updatedCount += 1;
      }
    }

    // Undo an early promotion: a bet with a known future tee instant and no
    // data yet can't be live (earlier syncs promoted by time of day only).
    if (!bet.personal && bet.status === "live" && bet.teeAt && Date.now() < new Date(bet.teeAt).getTime()
        && (bet.thru === null || bet.thru === undefined) && (bet.stat === null || bet.stat === undefined)) {
      bet.status = "pending";
      updatedCount += 1;
    }

    if (bet.status === "hit" || bet.status === "miss") continue; // already decided - stop pulling for it
    if (bet.status === "pending") continue; // hasn't teed off yet - nothing to fetch

    const tournamentMap = mapping.tournaments[bet.t];
    const isDpwt = tournamentMap?.dataSource === "dpwt";
    if (!tournamentMap?.pgaId && !isDpwt) continue;
    if (tournamentMap.suspendedType && tournamentMap.suspendedType !== "none") continue; // play stopped - nothing new to fetch
    const tournamentId = tournamentMap.pgaId; // unused on the dpwt branch below, which reads tournamentMap.dpwt.eventId instead

    try {
      const parsed = parseBetType(bet.bet);

      // Personal plays: a completely separate handling path, but reusing
      // the exact same leaderboard/openPlayers caches as everything else
      // below (same tournament, same dataSource) rather than fetching
      // anything twice.
      if (bet.personal) {
        const useOpen = tournamentMap.dataSource === "theopen";
        const useDpwt = tournamentMap.dataSource === "dpwt";

        // Tournament-long personal plays (Winner/Top N/Make Cut/H2H/Tie/R1
        // Leader/Lowest Round) all need full-field data - europeantour.com
        // itself has no usable feed for that (Akamai-blocked, see
        // lib/dpwt.ts), but DataGolf's own live-model page for this tour
        // does, scraped independently in lib/dgEuroLiveModel.ts. Each block
        // below gets a DPWT branch alongside its existing PGA Tour/
        // theopen.com ones, using the same getDpwtRoundStat/positions
        // pattern as everything else.
        let dgEuroModel: DgEuroLiveModel | null = null;
        if (useDpwt) {
          dgEuroModel = await getDgEuroModel(bet.t);
          if (!dgEuroModel) {
            errors.push(`${bet.player ?? bet.t}: couldn't reach DataGolf's DP World Tour data this pass`);
            continue;
          }
        }

        if (useOpen) {
          if (!openPlayersCache) {
            const raw = await fetchOpenLeaderboard();
            openPlayersCache = extractOpenPlayers(raw);
          }
        } else if (!useDpwt && !leaderboardCache.get(tournamentId)) {
          const raw = await fetchPgaLeaderboard(tournamentId);
          leaderboardCache.set(tournamentId, extractPlayers(raw));
        }
        const openPlayers = useOpen ? openPlayersCache! : null;
        const pgaPlayers = useOpen || useDpwt ? null : leaderboardCache.get(tournamentId)!;

        if (parsed.label === "WINNER" || parsed.label === "TOP_N") {
          // Live position only - both settle by hand per TedBeans' own
          // call, never auto-graded.
          let positions = positionsCache.get(bet.t);
          if (!positions) {
            const entries: PositionEntry[] = useOpen
              ? openPlayers!.map((p) => {
                  const s = computeOpenStats(p, null);
                  return { id: p.id, totalToPar: s.holesPlayed > 0 ? s.totalToPar : null };
                })
              : useDpwt
              ? dgEuroModel!.players.map((p) => ({ id: p.playerNum, totalToPar: p.currentScore }))
              : pgaPlayers!.map((p) => ({ id: p.id, totalToPar: p.total }));
            positions = computePositions(entries);
            positionsCache.set(bet.t, positions);
          }

          const stat = useOpen
            ? await getOpenRoundStat(openPlayers!, bet.player, null)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, bet.player, null)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, null);
          if (!stat) {
            errors.push(`${bet.player}: no match on leaderboard (personal play)`);
            if (bet.autoEnabled) { bet.thru = null; bet.auto = null; } // don't leave stale auto data looking current
            continue;
          }

          bet.thru = stat.thru;
          bet.stat = stat.scoreToPar;
          bet.auto = {
            thru: stat.thru,
            scoreToPar: stat.scoreToPar,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            position: positions.get(stat.id) ?? null,
          };
          updatedCount += 1;
          continue;
        }

        if (parsed.label === "MAKE_CUT") {
          // Position is informational only (not used for grading - see
          // gradeMakeCut below), but useful context for how safely inside
          // or outside the cut line someone currently sits.
          let positions = positionsCache.get(bet.t);
          if (!positions) {
            const entries: PositionEntry[] = useOpen
              ? openPlayers!.map((p) => {
                  const s = computeOpenStats(p, null);
                  return { id: p.id, totalToPar: s.holesPlayed > 0 ? s.totalToPar : null };
                })
              : useDpwt
              ? dgEuroModel!.players.map((p) => ({ id: p.playerNum, totalToPar: p.currentScore }))
              : pgaPlayers!.map((p) => ({ id: p.id, totalToPar: p.total }));
            positions = computePositions(entries);
            positionsCache.set(bet.t, positions);
          }

          const r1 = useOpen
            ? await getOpenRoundStat(openPlayers!, bet.player, 1)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, bet.player, 1)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, 1);
          const r2 = useOpen
            ? await getOpenRoundStat(openPlayers!, bet.player, 2)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, bet.player, 2)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, 2);

          if (!r1) {
            errors.push(`${bet.player}: no match on leaderboard (personal play)`);
            if (bet.autoEnabled) { bet.thru = null; bet.auto = null; } // don't leave stale auto data looking current
            continue;
          }

          // DataGolf's own live make-cut probability - for DPWT, this
          // tour's own blob already carries it per player (see
          // DgEuroPlayerRow.cutProb), no separate fetch needed. For PGA
          // Tour it's a genuinely separate page/fetch (getDataGolfCutProb).
          const dgCutProb = useDpwt
            ? findDgEuroPlayerMatch(bet.player, dgEuroModel!.players)?.cutProb ?? null
            : await getDataGolfCutProb(bet.player);

          // For display: always show the tournament cumulative score and
          // total holes completed across all rounds (same as TOP_N legs).
          // This means between rounds you see "-3 thru 18 (F)" rather than
          // "— thru —" which is what the current-round thru gives when
          // nobody has teed off yet. Grading still uses r1/r2 individually.
          const cumulative = useOpen
            ? await getOpenRoundStat(openPlayers!, bet.player, null)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, bet.player, null)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, null);

          const roundOneFinished = r1.thru === 18;
          const activeRound = roundOneFinished && r2 ? 2 : 1;
          const active = activeRound === 2 ? r2! : r1;

          // Display uses cumulative stats (total score + total holes across all rounds).
          // bet.stat and grading still use the active round's data.
          const displayThru = cumulative?.thru ?? active.thru;
          const displayScore = cumulative?.scoreToPar ?? active.scoreToPar;

          bet.thru = displayThru;
          bet.stat = active.scoreToPar;
          bet.auto = {
            thru: displayThru,
            scoreToPar: displayScore,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            position: positions.get(active.id) ?? null,
            dgCutProb,
            currentRound: activeRound,
          };

          const graded = gradeMakeCut(
            { thru: r1.thru, scoreToPar: r1.scoreToPar },
            { thru: r2?.thru ?? null, scoreToPar: r2?.scoreToPar ?? null },
            tournamentMap.cutLine
          );
          if (graded) bet.status = graded;

          updatedCount += 1;
          continue;
        }

        if (parsed.label === "R1_LEADER") {
          if (useOpen) {
            errors.push(`${bet.player}: R1 Leader grading isn't supported yet for theopen.com tournaments`);
            continue;
          }

          const match = useDpwt ? findDgEuroPlayerMatch(bet.player, dgEuroModel!.players) : findPlayerMatch(bet.player, pgaPlayers!);
          if (!match) {
            errors.push(`${bet.player}: no match on leaderboard (personal play)`);
            if (bet.autoEnabled) { bet.thru = null; bet.auto = null; } // don't leave stale auto data looking current
            continue;
          }
          const matchId = useDpwt ? (match as any).playerNum : (match as any).id;
          const matchThru = useDpwt ? getDpwtRoundStat(dgEuroModel!, bet.player, null)?.thru ?? null : (match as any).thru;
          const matchTotal = useDpwt ? getDpwtRoundStat(dgEuroModel!, bet.player, null)?.scoreToPar ?? null : (match as any).total;

          // Live position reuses the same whole-field standings as WINNER/
          // TOP_N above - while Round 1 is the only round played, "current
          // position" and "Round 1 position" are the same thing, so this
          // reads correctly even before the field-wide lock below fires.
          let positions = positionsCache.get(bet.t);
          if (!positions) {
            const entries: PositionEntry[] = useDpwt
              ? dgEuroModel!.players.map((p) => ({ id: p.playerNum, totalToPar: p.currentScore }))
              : pgaPlayers!.map((p) => ({ id: p.id, totalToPar: p.total }));
            positions = computePositions(entries);
            positionsCache.set(bet.t, positions);
          }

          bet.thru = matchThru;
          bet.stat = matchTotal;
          bet.auto = {
            thru: matchThru,
            scoreToPar: matchTotal,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            position: positions.get(matchId) ?? null,
          };
          updatedCount += 1;

          // Field-wide Round 1 lock - computed once per tournament per sync
          // pass (see findRound1Leaders/findDgEuroRound1Leaders for exactly
          // what this waits on).
          let r1Info = r1LeaderCache.get(bet.t);
          if (r1Info === undefined) {
            r1Info = useDpwt ? findDgEuroRound1Leaders(dgEuroModel!) : findRound1Leaders(pgaPlayers!);
            r1LeaderCache.set(bet.t, r1Info);
          }
          if (!r1Info) {
            bet.r1LockCandidateSince = null; // not settled - reset the confirmation window if one was running
            continue;
          }

          // Don't commit the grade off the very first sync pass that looks
          // settled - a genuinely late tee time that hasn't shown up in the
          // data yet (see findRound1Leaders' known limitation) would look
          // identical to "everyone's done" for exactly one pass. Waiting a
          // few sync cycles for the same settled read to hold steady costs
          // a few minutes of latency in exchange for real protection
          // against locking in a wrong grade that never self-corrects.
          const CONFIRMATION_WINDOW_MS = 3 * 60 * 1000;
          if (!bet.r1LockCandidateSince) {
            bet.r1LockCandidateSince = new Date().toISOString();
            continue;
          }
          const settledForMs = Date.now() - new Date(bet.r1LockCandidateSince).getTime();
          if (settledForMs < CONFIRMATION_WINDOW_MS) continue;

          if (r1Info.tiedIds.has(matchId)) {
            bet.status = "hit";
            bet.deadHeatDivisor = r1Info.divisor;
          } else if (matchThru === 18 && matchTotal !== null) {
            bet.status = "miss";
          }
          continue;
        }

        if (parsed.label === "LOW_ROUND") {
          if (useOpen) {
            errors.push(`${bet.player}: Lowest Round tracking isn't supported yet for theopen.com tournaments`);
            continue;
          }

          let history: RoundScoreHistory;
          let matchThru: number | null;
          let matchScore: number | null;
          let matchId: string | null;

          if (useDpwt) {
            history = dgEuroToRoundScoreHistory(dgEuroModel!);
            const match = findDgEuroPlayerMatch(bet.player, dgEuroModel!.players);
            const stat = match ? getDpwtRoundStat(dgEuroModel!, bet.player, null) : null;
            matchThru = stat?.thru ?? null;
            matchScore = stat?.scoreToPar ?? null;
            matchId = match?.playerNum ?? null;
          } else {
            // Every completed round gets permanently recorded the moment
            // it's seen at thru===18 - the live leaderboard only ever shows
            // the CURRENT round's score, so once the tournament moves on to
            // the next round, an earlier round's individual score is gone
            // from this feed for good unless it was captured when it happened.
            const currentRound = inferCurrentRound(bet.t, bets, archivedBetsForStartCheck);
            if (currentRound) {
              await recordCompletedRounds(tournamentId, currentRound, pgaPlayers!);
            }
            history = await getRoundScoreHistory(tournamentId);
            const match = findPlayerMatch(bet.player, pgaPlayers!);
            matchThru = match?.thru ?? null;
            matchScore = match?.total ?? null;
            matchId = match?.id ?? null;
          }

          const standing = computeLowRoundStanding(history);
          const playerRounds = matchId ? Object.values(history).flat().filter((e) => e.playerId === matchId) : [];
          const playerBest = playerRounds.length ? Math.min(...playerRounds.map((e) => e.score)) : null;

          bet.auto = {
            thru: matchThru,
            scoreToPar: matchScore,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            lowRoundHolder: standing ? standing.holders.map((h) => h.name).join(", ") : null,
            lowRoundScore: standing ? standing.minScore : null,
            playerBestRound: playerBest,
          };
          updatedCount += 1;
          // Always graded by hand, same as WINNER_SCORE - confirming
          // nobody still playing (in this round or a later one) can still
          // beat or tie the current low needs the whole field to finish
          // every round, which isn't something to guess at automatically.
          continue;
        }

        if (parsed.label === "H2H" || parsed.label === "TIE") {
          const roundNum = parsed.h2hScope === "round" ? parsed.h2hRoundNum ?? null : null;
          const opponentName = parsed.h2hOpponent || "";

          const subjectStat = useOpen
            ? await getOpenRoundStat(openPlayers!, bet.player, roundNum)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, bet.player, roundNum)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, roundNum);
          const opponentStat = useOpen
            ? await getOpenRoundStat(openPlayers!, opponentName, roundNum)
            : useDpwt
            ? getDpwtRoundStat(dgEuroModel!, opponentName, roundNum)
            : await getPgaRoundStat(tournamentId, pgaPlayers!, opponentName, roundNum);

          if (!subjectStat || !opponentStat) {
            errors.push(`${bet.player} vs ${opponentName}: couldn't match both players on the leaderboard`);
            if (bet.autoEnabled) { bet.thru = null; bet.auto = null; } // don't leave stale auto data looking current
            continue;
          }

          bet.thru = subjectStat.thru;
          bet.stat = subjectStat.scoreToPar;
          bet.auto = {
            thru: subjectStat.thru,
            scoreToPar: subjectStat.scoreToPar,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            opponentScoreToPar: opponentStat.scoreToPar,
            opponentThru: opponentStat.thru,
          };

          // Round scope: both already fetched for that exact round, so
          // just check both are thru 18. Tournament scope: needs both
          // players to have finished round 4 specifically - a player who
          // missed the cut never reaches round 4, so a missed-cut pairing
          // simply never auto-grades here (safer than guessing at a "made
          // the cut" signal neither feed reliably exposes) and needs
          // settling by hand, same as Winner/Top N already do.
          const FINAL_ROUND = 4;
          let bothFinished: boolean;
          if (parsed.h2hScope === "round") {
            bothFinished = subjectStat.thru === 18 && opponentStat.thru === 18;
          } else {
            const subjectFinal = useOpen
              ? await getOpenRoundStat(openPlayers!, bet.player, FINAL_ROUND)
              : useDpwt
              ? getDpwtRoundStat(dgEuroModel!, bet.player, FINAL_ROUND)
              : await getPgaRoundStat(tournamentId, pgaPlayers!, bet.player, FINAL_ROUND);
            const opponentFinal = useOpen
              ? await getOpenRoundStat(openPlayers!, opponentName, FINAL_ROUND)
              : useDpwt
              ? getDpwtRoundStat(dgEuroModel!, opponentName, FINAL_ROUND)
              : await getPgaRoundStat(tournamentId, pgaPlayers!, opponentName, FINAL_ROUND);
            bothFinished = subjectFinal?.thru === 18 && opponentFinal?.thru === 18;
          }

          if (bothFinished && subjectStat.scoreToPar !== null && opponentStat.scoreToPar !== null) {
            if (parsed.label === "TIE") {
              // Here an exact tie IS the win condition - unlike H2H, there's
              // no ambiguity to leave unresolved: any inequality is an
              // unambiguous, immediate loss.
              bet.status = subjectStat.scoreToPar === opponentStat.scoreToPar ? "hit" : "miss";
            } else if (subjectStat.scoreToPar < opponentStat.scoreToPar) {
              bet.status = "hit";
            } else if (subjectStat.scoreToPar > opponentStat.scoreToPar) {
              bet.status = "miss";
            }
            // H2H exact tie: most books push (refund) a head-to-head rather
            // than lose it, and there's no "push" status here yet - leave
            // it for you to settle by hand rather than guessing it as a loss.
          }

          updatedCount += 1;
          continue;
        }

        // Unrecognized personal bet type OR a round-scoped stat bet
        // (Score/GIR/Birdies/Bogeys/Pars/Fairways). Stat bets use the
        // exact same bet-phrase format as regular bets and their round
        // label is set to the actual round ("Round 1", "Round 2", etc.)
        // rather than PERSONAL_ROUND_LABEL, so they fall through here and
        // get picked up by the regular stat/grading pipeline below -
        // everything just works because parseBetType already handles those
        // phrases, and the data fetching is keyed on tournamentId not round.
        // Only the true unrecognized types (which shouldn't happen given
        // the parser) are skipped entirely.
        if (!["SCORE", "GIR", "BIRDIES", "BOGEYS", "PARS", "FAIRWAYS", "WINNER_SCORE", "HOLE_SCORE"].includes(parsed.label)) {
          continue;
        }
        // Fall through to the regular stat/grading pipeline below.
      }

      if (tournamentMap.dataSource === "dpwt") {
        // europeantour.com itself remains Akamai-blocked (see lib/dpwt.ts
        // for the full curl-test history) - but DataGolf's own live-model
        // page for this tour isn't, and carries hole-by-hole strokes plus
        // each hole's par for every round played (see lib/dgEuroLiveModel.ts,
        // including a real discrepancy caught and worked around there
        // before trusting any of this). GIR/Fairways stay manual - nothing
        // in this blob exposes hit/miss data the way the leaderboard does
        // for score.
        const model = await getDgEuroModel(bet.t);
        if (!model) {
          errors.push(`${bet.t}: couldn't reach DataGolf's DP World Tour data this pass`);
          continue;
        }

        if (parsed.label === "GIR" || parsed.label === "FAIRWAYS") {
          // No data source for this on DP World Tour - stays manual,
          // same as it's always been. Deliberately not an error.
          continue;
        }

        if (parsed.label === "WINNER_SCORE") {
          const leader = findDgEuroLeader(model);
          if (!leader) {
            errors.push(`${bet.t}: couldn't find a tournament leader (DP World Tour)`);
            continue;
          }
          // Cumulative tournament thru, not just the current round's -
          // deliberately NOT summing hole-by-hole across rounds here
          // (player_scores doesn't reliably retain prior rounds, see the
          // getDgEuroCurrentRoundStat header for the real case that broke
          // that approach). Instead: leader.player.round already says
          // which round current thru belongs to, so completed prior
          // rounds are assumed full (18 each) - no dependency on
          // player_scores retaining anything beyond what's already
          // trusted for the current round.
          const roundThru =
            typeof leader.player.thru === "number" ? leader.player.thru : leader.player.thru === "F" ? 18 : null;
          const cumulativeThru =
            leader.player.round !== null && roundThru !== null
              ? (leader.player.round - 1) * 18 + roundThru
              : roundThru;
          bet.thru = cumulativeThru;
          bet.stat = leader.totalToPar;
          bet.auto = {
            thru: cumulativeThru,
            scoreToPar: leader.totalToPar,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            leaderName: leader.player.displayName,
          };
          updatedCount += 1;
          continue;
        }

        const dpwtRow = findDgEuroPlayerMatch(bet.player, model.players);
        if (!dpwtRow) {
          errors.push(`${bet.player}: no match on DataGolf's DP World Tour data - check the name is spelled exactly as DataGolf has it`);
          // A failed match must never leave stale auto data sitting there
          // looking current - a real case showed exactly this (a one-
          // letter name typo caused the match to correctly fail, but the
          // bet card kept showing an old number from before the typo
          // started failing, indistinguishable from live tracking). Only
          // clear it when the bet is actually on auto - a manual override
          // is intentional and shouldn't be wiped by a sync failure.
          if (bet.autoEnabled) {
            bet.thru = null;
            bet.auto = null;
          }
          continue;
        }
        const dpwtRoundNum = roundNumberFromLabel(bet.r);

        if (parsed.label === "HOLE_SCORE" && parsed.holeNumber) {
          const lookup = dpwtRoundNum ? computeDgEuroHoleScore(model, dpwtRow.playerNum, dpwtRoundNum, parsed.holeNumber) : { thru: 0 as const, diff: null };
          bet.thru = lookup.thru;
          bet.stat = lookup.diff;
          bet.auto = {
            thru: lookup.thru, scoreToPar: lookup.diff,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
          };
          if (bet.status === "live") {
            const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
            if (graded) bet.status = graded;
          }
          updatedCount += 1;
          continue;
        }

        const dpwtStats = dpwtRoundNum ? getDgEuroCurrentRoundStat(model, dpwtRow, dpwtRoundNum) : null;

        if (!dpwtStats || dpwtStats.scoreToPar === null) {
          // Don't silently leave bet.auto at null with no explanation -
          // that's indistinguishable from "working but genuinely nothing
          // to report yet" and was a real gap that made a previous bug
          // invisible. Report exactly what's missing: either the round
          // number itself didn't parse from bet.r, or there's genuinely
          // nothing usable yet for this round from either hole-by-hole
          // detail or the leaderboard summary fallback (getDgEuroCurrentRoundStat
          // already tries both before giving up).
          errors.push(
            dpwtRoundNum
              ? `${bet.player}: no data yet for round ${dpwtRoundNum} (DP World Tour, DataGolf)`
              : `${bet.player}: couldn't determine round number from "${bet.r}" (DP World Tour)`
          );
        }

        bet.thru = dpwtStats?.thru ?? null;
        bet.auto = {
          thru: dpwtStats?.thru ?? null,
          scoreToPar: dpwtStats?.scoreToPar ?? null,
          birdies: dpwtStats?.birdies ?? null,
          bogeys: dpwtStats?.bogeys ?? null,
          pars: dpwtStats?.pars ?? null,
          eagles: dpwtStats?.eagles ?? null,
          doubleBogeys: dpwtStats?.doubleBogeys ?? null,
          gir: null, fairways: null,
          updatedAt: new Date().toISOString(),
        };

        if (dpwtStats && dpwtStats.scoreToPar !== null) {
          if (parsed.label === "SCORE") {
            bet.stat = dpwtStats.scoreToPar;
          } else if (dpwtStats.fromHoleData) {
            // Birdies/Bogeys/Pars can't be derived from the fallback path
            // (no hole-by-hole detail to count from) - only set these when
            // the stats genuinely came from real hole data, otherwise
            // leave bet.stat alone rather than let null+null silently
            // become 0 and grade as if zero birdies were confirmed.
            if (parsed.label === "BIRDIES") {
              bet.stat = dpwtStats.birdies! + dpwtStats.eagles!; // birdiesOrBetter, matching every other tour's convention
            } else if (parsed.label === "BOGEYS") {
              bet.stat = dpwtStats.bogeys! + dpwtStats.doubleBogeys!; // bogeysOrWorse
            } else if (parsed.label === "PARS") {
              bet.stat = dpwtStats.pars;
            }
          } else if (
            (parsed.label === "BIRDIES" || parsed.label === "BOGEYS" || parsed.label === "PARS") &&
            dpwtRoundNum
          ) {
            // This is the exact gap that made tonight's birdies stall
            // impossible to diagnose without a manual capture: Score kept
            // updating off the "today" fallback while Birdies silently sat
            // at its last value with nothing logged. Surface WHY hole data
            // isn't available yet, right in the errors panel, instead of
            // requiring a page-source pull to find out after the fact.
            errors.push(
              `${bet.player}: Birdies/Bogeys/Pars not updated this sync - ${diagnoseDgEuroRoundStatsGap(model, dpwtRow.playerNum, dpwtRoundNum)} (DP World Tour, DataGolf)`
            );
          }
        }

        if (bet.status === "live") {
          const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
          if (graded) bet.status = graded;
        }

        updatedCount += 1;
        continue;
      }

      if (tournamentMap.dataSource === "theopen") {
        // theopen.com's own feed: score/birdies/bogeys/pars are derived
        // directly from hole-by-hole strokes vs par - no second call
        // needed. GIR/Fairways come from a separate `statistics` feed
        // (confirmed shape - see computeOpenGirFairways in
        // lib/openMatch.ts), fetched lazily below only when a GIR bet
        // actually needs it.
        if (!openPlayersCache) {
          const raw = await fetchOpenLeaderboard();
          openPlayersCache = extractOpenPlayers(raw);
        }
        const players = openPlayersCache;

        if (parsed.label === "WINNER_SCORE") {
          const leader = findOpenLeader(players);
          if (!leader) {
            errors.push(`${bet.t}: couldn't find a tournament leader (theopen)`);
            continue;
          }
          // roundNumber: null → cumulative across every round played so
          // far (holesPlayed), same convention getOpenRoundStat already
          // uses for tournament-wide views - NOT roundNumberFromLabel(bet.r),
          // which would only give this one round's holes and silently
          // pace a 72-hole bet against 18.
          const leaderStats = computeOpenStats(leader.player, null);
          bet.thru = leaderStats.holesPlayed;
          bet.stat = leader.totalToPar;
          bet.auto = {
            thru: leaderStats.holesPlayed,
            scoreToPar: leader.totalToPar,
            birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
            updatedAt: new Date().toISOString(),
            leaderName: leader.player.displayName,
          };
          updatedCount += 1;
          continue;
        }

        if (parsed.label === "HOLE_SCORE") {
          // Not built yet for theopen.com - PGA Tour and DP World Tour
          // roster/manual-grade only for now. Bail explicitly rather than
          // fall through, since the full-round hole fetch below would
          // otherwise set a misleading thru (whole round played, not
          // "has this specific hole been played").
          continue;
        }

        const row = findOpenPlayerMatch(bet.player, players);
        if (!row) {
          errors.push(`${bet.player}: no match on theopen.com leaderboard`);
          continue;
        }
        const roundNum = roundNumberFromLabel(bet.r);
        const holeRange: [number, number] | undefined =
          parsed.segment === "front9" ? [1, 9] : parsed.segment === "back9" ? [10, 18] : undefined;
        const stats = computeOpenStats(row, roundNum, holeRange);

        let girFairways: { gir: string | null; girCount: number | null; fairways: string | null; fairwaysCount: number | null; fairwaysThru: number | null } = {
          gir: null,
          girCount: null,
          fairways: null,
          fairwaysCount: null,
          fairwaysThru: null,
        };
        // Fetched for every straight bet on a theopen.com tournament, not
        // just GIR bets - it's useful context for any bet on that player's
        // round, and the statistics feed itself is cached once per
        // tournament per sync pass regardless of how many bets use it.
        if (!openStatsCache) {
          openStatsCache = await fetchOpenStatistics();
        }
        girFairways = computeOpenGirFairways(row, roundNum, openStatsCache);

        bet.thru = stats.thru;
        bet.auto = {
          thru: stats.thru,
          scoreToPar: stats.scoreToPar,
          birdies: stats.birdies,
          bogeys: stats.bogeys,
          pars: stats.pars,
          eagles: stats.eagles,
          doubleBogeys: stats.doubleBogeys,
          gir: girFairways.gir,
          fairways: girFairways.fairways,
          updatedAt: new Date().toISOString(),
        };

        if (parsed.label === "SCORE" && stats.scoreToPar !== null) {
          bet.stat = stats.scoreToPar;
        } else if (parsed.label === "BIRDIES") {
          bet.stat = stats.birdiesOrBetter;
        } else if (parsed.label === "BOGEYS") {
          bet.stat = stats.bogeysOrWorse;
        } else if (parsed.label === "PARS") {
          bet.stat = stats.pars;
        } else if (parsed.label === "GIR" && girFairways.girCount !== null) {
          bet.stat = girFairways.girCount;
        } else if (parsed.label === "FAIRWAYS" && girFairways.fairwaysCount !== null) {
          bet.stat = girFairways.fairwaysCount;
          if (girFairways.fairwaysThru !== null) {
            bet.thru = girFairways.fairwaysThru;
            bet.auto.thru = girFairways.fairwaysThru;
          }
        }

        if (bet.status === "live") {
          const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
          if (graded) bet.status = graded;
        }

        updatedCount += 1;
        continue;
      }

      let players = leaderboardCache.get(tournamentId);
      if (!players) {
        const raw = await fetchPgaLeaderboard(tournamentId);
        players = extractPlayers(raw);
        leaderboardCache.set(tournamentId, players);
      }

      // Tournament-long "winning score" bets track whoever is currently in
      // 1st place, not a specific named player - no scorecard fetch needed,
      // and never auto-graded (see autoGradeStatus), so this just updates
      // the live number for you to eyeball and settle by hand.
      if (parsed.label === "WINNER_SCORE") {
        const leader = findLeader(players);
        if (!leader) {
          errors.push(`${bet.t}: couldn't find a tournament leader`);
          continue;
        }
        // Pace this against holes played across the WHOLE tournament, not
        // just the leader's current round - leader.thru is only the
        // current-round figure (e.g. 18 after a finished R2), which would
        // silently pace a 72-hole bet against 18 holes. getPgaRoundStat's
        // null-roundNum branch already does the real cumulative-thru sum
        // (used elsewhere for the same reason) - reuse it here.
        const leaderCumulative = await getPgaRoundStat(tournamentId, players, leader.displayName, null);
        bet.thru = leaderCumulative?.thru ?? leader.thru;
        bet.stat = leader.total;
        bet.auto = {
          thru: leaderCumulative?.thru ?? leader.thru,
          scoreToPar: leader.total,
          birdies: null,
          bogeys: null,
          pars: null,
          eagles: null,
          doubleBogeys: null,
          gir: null,
          fairways: null,
          updatedAt: new Date().toISOString(),
          leaderName: leader.displayName,
        };
        updatedCount += 1;
        continue;
      }

      const row = findPlayerMatch(bet.player, players);
      if (!row) {
        errors.push(`${bet.player}: no match on leaderboard`);
        if (bet.autoEnabled) { bet.thru = null; bet.auto = null; } // don't leave stale auto data looking current
        continue;
      }

      const roundNum = roundNumberFromLabel(bet.r);

      // Front 9 / Back 9 score bets need literal hole numbers 1-9 or
      // 10-18, which the round-aggregate scorecard call doesn't have -
      // this needs the same hole-by-hole data the scorecard popover uses.
      if (parsed.segment) {
        const holeKey = `holes:${tournamentId}:${row.id}`;
        let holeJson = scorecardCache.get(holeKey);
        if (holeJson === undefined) {
          try {
            holeJson = await fetchPlayerHoleScores(tournamentId, row.id);
          } catch {
            holeJson = null;
          }
          scorecardCache.set(holeKey, holeJson);
        }
        const segStats = holeJson ? computeSegmentStats(holeJson, roundNum, parsed.segment) : null;

        bet.thru = segStats?.thru ?? null;
        bet.stat = segStats?.scoreToPar ?? null;
        bet.auto = {
          thru: segStats?.thru ?? null,
          scoreToPar: segStats?.scoreToPar ?? null,
          birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
          updatedAt: new Date().toISOString(),
        };

        if (bet.status === "live") {
          const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
          if (graded) bet.status = graded;
        }
        updatedCount += 1;
        continue;
      }

      // Single-hole outcome bets ("Hole 1 Birdie or Better") - need the
      // same hole-by-hole data as the segment branch above, just looking
      // up one specific hole instead of a range. thru here means "has
      // this hole been completed" (0 or 1), not holes played - see
      // computeHoleScore and the HOLE_SCORE branch in autoGradeStatus.
      if (parsed.label === "HOLE_SCORE" && parsed.holeNumber) {
        const holeKey = `holes:${tournamentId}:${row.id}`;
        let holeJson = scorecardCache.get(holeKey);
        if (holeJson === undefined) {
          try {
            holeJson = await fetchPlayerHoleScores(tournamentId, row.id);
          } catch {
            holeJson = null;
          }
          scorecardCache.set(holeKey, holeJson);
        }
        const lookup = holeJson ? computeHoleScore(holeJson, roundNum, parsed.holeNumber) : { thru: 0 as const, diff: null };

        bet.thru = lookup.thru;
        bet.stat = lookup.diff;
        bet.auto = {
          thru: lookup.thru, scoreToPar: lookup.diff,
          birdies: null, bogeys: null, pars: null, eagles: null, doubleBogeys: null, gir: null, fairways: null,
          updatedAt: new Date().toISOString(),
        };

        if (bet.status === "live") {
          const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
          if (graded) bet.status = graded;
        }
        updatedCount += 1;
        continue;
      }

      const scorecardKey = `${tournamentId}:${row.id}`;
      let scorecardJson = scorecardCache.get(scorecardKey);
      if (scorecardJson === undefined) {
        try {
          scorecardJson = await fetchPlayerScorecardStats(tournamentId, row.id);
        } catch {
          scorecardJson = null; // don't let a scorecard failure block the score-only bets
        }
        scorecardCache.set(scorecardKey, scorecardJson);
      }
      const scorecard = scorecardJson ? extractScorecardStats(scorecardJson, roundNum) : null;

      // For stat bets, derive thru from hole-by-hole data for the specific
      // round rather than row.thru from the leaderboard. row.thru reflects
      // the current active round's progress, but between rounds it carries
      // over the previous round's final thru (e.g. 18 from R2 bleeds onto
      // an R3 bet before R3 starts). computeFullRoundStats counts finalized
      // holes for the specific round number, returning null if that round
      // hasn't been played yet - which is exactly what we want.
      const holeKey = `holes:${tournamentId}:${row.id}`;
      let holeJson = scorecardCache.get(holeKey);
      if (holeJson === undefined) {
        try {
          holeJson = await fetchPlayerHoleScores(tournamentId, row.id);
        } catch {
          holeJson = null;
        }
        scorecardCache.set(holeKey, holeJson);
      }
      const roundThru = holeJson ? (computeFullRoundStats(holeJson, roundNum)?.thru || null) : null;
      // Fall back to row.thru only if we couldn't get hole data at all
      const effectiveThru = roundThru ?? (holeJson === null ? row.thru : null);

      bet.thru = effectiveThru;
      // If this round hasn't started yet (no holes played), clear the stat
      // so we don't display stale values from a previous completed round.
      if (effectiveThru === null) {
        bet.stat = null;
        bet.auto = {
          thru: null, scoreToPar: null, birdies: null, bogeys: null, pars: null,
          eagles: null, doubleBogeys: null, gir: null, fairways: null,
          updatedAt: new Date().toISOString(),
        };
        updatedCount += 1;
        continue;
      }
      // Derive all scoring stats from hole-by-hole status flags — always
      // more current than the aggregate stats section which can lag by
      // several holes. holeJson is already fetched above for thru.
      let holeEagles = 0, holeBirdies = 0, holePars = 0, holeBogeys = 0, holeDoubleBogeys = 0;
      if (holeJson) {
        const holeRounds: any[] = (holeJson as any)?.roundScores || [];
        const holeRound = holeRounds.find((r: any) => r.roundNumber === roundNum);
        if (holeRound) {
          const allHoles = [...(holeRound.firstNine?.holes || []), ...(holeRound.secondNine?.holes || [])];
          for (const h of allHoles.filter((h: any) => h.score && h.score !== "-")) {
            // Use score - par directly rather than the status field — status
            // strings vary across API versions and can be missing/null, but
            // score and par are always present and unambiguous.
            const diff = parseInt(h.score, 10) - (h.par || 0);
            if (diff <= -2) holeEagles++;
            else if (diff === -1) holeBirdies++;
            else if (diff === 0) holePars++;
            else if (diff === 1) holeBogeys++;
            else if (diff >= 2) holeDoubleBogeys++;
          }
        }
      }
      const holeStatsAvailable = holeJson !== null;
      const holeBirdiesOrBetter = holeStatsAvailable ? holeBirdies + holeEagles : null;
      const holeBogeysOrWorse = holeStatsAvailable ? holeBogeys + holeDoubleBogeys : null;

      bet.auto = {
        thru: effectiveThru,
        scoreToPar: row.score,
        // Prefer hole-by-hole counts — more current than aggregate stats section
        birdies: holeStatsAvailable ? holeBirdies : scorecard?.birdies ?? null,
        bogeys: holeStatsAvailable ? holeBogeys : scorecard?.bogeys ?? null,
        pars: holeStatsAvailable ? holePars : scorecard?.pars ?? null,
        eagles: holeStatsAvailable ? holeEagles : scorecard?.eagles ?? null,
        doubleBogeys: holeStatsAvailable ? holeDoubleBogeys : scorecard?.doubleBogeys ?? null,
        gir: scorecard?.gir ?? null,
        fairways: scorecard?.fairways ?? null,
        updatedAt: new Date().toISOString(),
      };

      if (parsed.label === "SCORE" && row.score !== null) {
        bet.stat = row.score;
      } else if (parsed.label === "GIR" && scorecard?.girCount !== null && scorecard?.girCount !== undefined) {
        bet.stat = scorecard.girCount;
        // GIR updates the moment an approach shot lands, which can be a
        // beat ahead of the hole-completion counter - use PGA Tour's own
        // GIR-specific holes-played count instead, so we never show a
        // greens count that's mathematically impossible for the thru
        // shown (e.g. "4 greens thru 3").
        if (scorecard.girThru !== null && scorecard.girThru !== undefined) {
          bet.thru = scorecard.girThru;
          bet.auto.thru = scorecard.girThru;
        }
      } else if (parsed.label === "FAIRWAYS" && scorecard?.fairwaysCount !== null && scorecard?.fairwaysCount !== undefined) {
        bet.stat = scorecard.fairwaysCount;
        // Fairway opportunities (par-4s/5s only) played so far, not total
        // holes played - a player thru 4 holes with one par-3 among them
        // has only had 3 chances to hit a fairway.
        if (scorecard.fairwaysThru !== null && scorecard.fairwaysThru !== undefined) {
          bet.thru = scorecard.fairwaysThru;
          bet.auto.thru = scorecard.fairwaysThru;
        }
      } else if (parsed.label === "BIRDIES") {
        bet.stat = holeBirdiesOrBetter ?? scorecard?.birdiesOrBetter ?? null;
      } else if (parsed.label === "BOGEYS") {
        bet.stat = holeBogeysOrWorse ?? scorecard?.bogeysOrWorse ?? null;
      } else if (parsed.label === "PARS") {
        bet.stat = holeStatsAvailable ? holePars : scorecard?.pars ?? null;
      }

      // Only progress a bet forward automatically while it's still live -
      // never overwrite a status you set by hand. (Pending bets already
      // got skipped above, before they ever reach here.)
      if (bet.status === "live") {
        const graded = autoGradeStatus(parsed, bet.stat, bet.thru);
        if (graded) bet.status = graded;
      }

      updatedCount += 1;
    } catch (e: any) {
      errors.push(`${bet.player}: ${e.message || "sync failed"}`);
    }
  }

  // Once every bet in a tournament+round is decided (win or loss), file the
  // whole round away to the recap automatically - but not until the day
  // it was actually played is over, so you can review the full day's
  // record on the live board before it moves to the recap.
  const groupMap: Record<string, Bet[]> = {};
  for (const b of bets) {
    const key = `${b.t}|||${b.r}`;
    (groupMap[key] = groupMap[key] || []).push(b);
  }
  const remaining: Bet[] = [];
  const toArchive: Bet[] = [];
  const archivedAt = new Date().toISOString();
  for (const key of Object.keys(groupMap)) {
    const groupBets = groupMap[key];
    const allDecided = groupBets.every((b) => b.status === "hit" || b.status === "miss");
    const groupDate = groupBets.find((b) => b.loadedDate)?.loadedDate;
    const dayIsOver = !groupDate || groupDate < todayCentral;
    if (allDecided && dayIsOver) {
      groupBets.forEach((b) => toArchive.push({ ...b, archivedAt }));
    } else {
      remaining.push(...groupBets);
    }
  }

  let finalBets = bets;
  let archivedCount = 0;
  if (toArchive.length > 0) {
    const existingArchive = (await redis.get<Bet[]>(ARCHIVE_KEY)) || [];
    await redis.set(ARCHIVE_KEY, [...existingArchive, ...toArchive]);
    finalBets = remaining;
    archivedCount = toArchive.length;
  }

  if (updatedCount > 0 || archivedCount > 0 || loadedDateBackfilled) {
    await redis.set(BETS_KEY, finalBets);
  }

  // Parlays never fetch anything themselves - just re-check each leg
  // against the live bets (post-sync) and the bet archive (which may have
  // just grown above), then file away any parlay that's now fully decided.
  const liveParlays = (await redis.get<Parlay[]>(PARLAYS_KEY)) || [];
  const archiveForLegs = (await redis.get<Bet[]>(ARCHIVE_KEY)) || [];
  if (liveParlays.length > 0) {
    const stillOpen: Parlay[] = [];
    const nowDecided: Parlay[] = [];
    for (const p of liveParlays) {
      if (p.manualStatus) {
        p.status = p.manualStatus;
      } else {
        const legStatuses = resolveLegStatuses(p.legs, finalBets, archiveForLegs);
        p.status = deriveParlayStatus(legStatuses);
        // Snapshot each leg's final status onto the leg ref so the recap
        // can color-code legs without needing the full bet lookup.
        legStatuses.forEach((ls, i) => {
          if (p.legs[i]) p.legs[i].status = ls.status as any;
        });
      }
      if (p.status === "hit" || p.status === "miss" || p.status === "push") {
        nowDecided.push({ ...p, archivedAt: new Date().toISOString() });
      } else {
        stillOpen.push(p);
      }
    }
    if (nowDecided.length > 0) {
      const existingParlayArchive = (await redis.get<Parlay[]>(PARLAY_ARCHIVE_KEY)) || [];
      await redis.set(PARLAY_ARCHIVE_KEY, [...existingParlayArchive, ...nowDecided]);
    }
    await redis.set(PARLAYS_KEY, stillOpen);
  }

  // A parlay's overall result locks in the instant any single leg is a
  // confirmed loss - that's correct grading, a parlay doesn't need every
  // leg to finish once one has already sunk it - but that also archives
  // the parlay right then, and only still-open parlays get their legs
  // re-checked above. Any leg that was still "live"/"pending" at that
  // exact moment would otherwise be frozen there forever, permanently
  // understating the X/Y legs counter in the recap even though that leg
  // went on to actually win or lose. So keep re-resolving legs for
  // already-archived parlays too, on every sync, until every leg has
  // reached a final hit/miss/push - without touching the parlay's own
  // already-decided overall status.
  const archivedParlays = (await redis.get<Parlay[]>(PARLAY_ARCHIVE_KEY)) || [];
  let archivedParlaysChanged = false;
  for (const p of archivedParlays) {
    const stillUnresolved = p.legs.some((l) => l.status !== "hit" && l.status !== "miss" && l.status !== "push");
    if (!stillUnresolved) continue;
    const legStatuses = resolveLegStatuses(p.legs, finalBets, archiveForLegs);
    legStatuses.forEach((ls, i) => {
      if (p.legs[i] && p.legs[i].status !== ls.status) {
        p.legs[i].status = ls.status as any;
        archivedParlaysChanged = true;
      }
    });
  }
  if (archivedParlaysChanged) {
    await redis.set(PARLAY_ARCHIVE_KEY, archivedParlays);
  }


  return noCacheJson({ ok: true, updated: updatedCount, archived: archivedCount, errors });
}

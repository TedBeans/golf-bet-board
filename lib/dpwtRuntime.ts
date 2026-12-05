// Shared DP World Tour runtime helpers: which source a tournament uses and
// how to turn the model into the rows/scorecards the leaderboard popups show.
import { redis } from "./redis";
import { gcEventIdFor } from "./gcEventIds";
import { fetchGolfChannelModel, loadGcHoleScores, GcNameStore } from "./golfChannel";
import { DgEuroLiveModel, fetchDgEuroLiveModel, findDgEuroPlayerMatch, computeDgEuroRoundStats } from "./dgEuroLiveModel";
import type { HoleScore, HoleScorecard } from "./pgaScorecard";

// Golf Channel is the default source for every DP World Tour tournament that
// has an event id in lib/gcEventIds.ts (Nedbank mid-round compare: all totals
// and pars agreed, Golf Channel was never behind and filled holes DataGolf
// lacked). An explicit mapping gcEventId wins; names in GC_OPT_OUT stay on
// DataGolf. Anything without an id (e.g. Open de Portugal) uses DataGolf, and
// the sync falls back to DataGolf whenever Golf Channel errors or is empty.
export const GC_OPT_OUT = new Set<string>([]);

export function resolveGcEventId(tm: { dataSource?: string; gcEventId?: string; startDate?: string; endDate?: string } | undefined, name: string): string | undefined {
  if (tm?.dataSource !== "dpwt") return undefined;
  if (tm.gcEventId) return tm.gcEventId;
  if (GC_OPT_OUT.has(name)) return undefined;
  return gcEventIdFor(name, { startDate: tm.startDate, endDate: tm.endDate }) ?? undefined;
}

export function gcNameStore(eventId: string): GcNameStore {
  const key = `golf-bet-board:gc-names:${eventId}`;
  return {
    load: async () => ((await redis.get(key)) as Record<string, { first: string; last: string }> | null) ?? {},
    save: async (names) => { await redis.set(key, names); },
  };
}

// Leaderboard-level model for the popup views: Golf Channel when the
// tournament uses it (falling back to DataGolf if it errors or is empty),
// otherwise DataGolf. No hole data is fetched here.
export async function loadDpwtLeaderboardModel(tm: any, name: string): Promise<{ model: DgEuroLiveModel; source: "golfchannel" | "datagolf" }> {
  const gcId = resolveGcEventId(tm, name);
  if (gcId) {
    try {
      const gc = await fetchGolfChannelModel(gcId, gcNameStore(gcId));
      if (gc.players.length > 0) return { model: gc, source: "golfchannel" };
    } catch { /* fall back to DataGolf */ }
  }
  return { model: await fetchDgEuroLiveModel(), source: "datagolf" };
}

function holeStatus(diff: number): string {
  if (diff <= -2) return "EAGLE";
  if (diff === -1) return "BIRDIE";
  if (diff === 0) return "PAR";
  if (diff === 1) return "BOGEY";
  if (diff === 2) return "DOUBLE_BOGEY";
  return "OTHER";
}

// One player-round as the same HoleScorecard the PGA popup renders. Golf
// Channel fetches that single scorecard on demand. Null when no hole data
// exists for that round yet.
export async function dpwtHoleScorecard(
  model: DgEuroLiveModel,
  source: "golfchannel" | "datagolf",
  playerName: string,
  roundNum: number,
): Promise<{ row: ReturnType<typeof findDgEuroPlayerMatch>; scorecard: HoleScorecard | null }> {
  const row = findDgEuroPlayerMatch(playerName, model.players);
  if (!row) return { row: null, scorecard: null };
  if (source === "golfchannel") {
    await loadGcHoleScores(model as any, [{ playerNum: row.playerNum, round: roundNum }]);
  }
  const round = model.playerScores?.[row.playerNum]?.[String(roundNum)];
  const courseHoles = round ? model.scorecard?.[round.course_code] : null;
  if (!round || !courseHoles) return { row, scorecard: null };
  const holes: HoleScore[] = [];
  for (let h = 1; h <= 18; h++) {
    const strokes = round[String(h)];
    const par = parseInt(String(courseHoles[String(h)]?.par), 10);
    if (isNaN(par)) continue;
    const score = typeof strokes === "number" ? strokes : null;
    holes.push({ hole: h, par, score, status: score === null ? null : holeStatus(score - par) });
  }
  if (!holes.some((x) => x.score !== null)) return { row, scorecard: null };
  return {
    row,
    scorecard: {
      firstNine: holes.filter((x) => x.hole <= 9),
      firstNineLabel: "OUT",
      secondNine: holes.filter((x) => x.hole >= 10),
      secondNineLabel: "IN",
    },
  };
}

export { computeDgEuroRoundStats };

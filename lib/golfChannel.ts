import type { DgEuroLiveModel, DgEuroPlayerRow, DgEuroRoundSummary } from "./dgEuroLiveModel";

// Golf Channel (golfchannel.com) live scoring, used for DP World Tour weeks
// DataGolf doesn't cover (e.g. the Australian Open). It's the same data the
// Google "leaderboard" card shows, served by a GraphQL endpoint that only
// works over GET (POST returns "Bad Request"). Every query is the two-step
// pattern the site's own JS uses: LastUpdated(id) -> {timestamp}, then the
// real query with that timestamp (the timestamp is REQUIRED - without it the
// data comes back null).
//
// Everything is converted into the same DgEuroLiveModel shape the DataGolf
// scraper produces, so the existing DP World Tour grading (Winner, Top N,
// Make Cut, matchups, Score, Birdies/Bogeys/Pars, ...) runs unchanged.
// GIR/Fairways stay manual, exactly like every other DP World Tour week.
//
// Query IDs (all verified against live data, 2026-12-03):
//   leaderboard  event-<eventId>-leaderboard
//   par/course   event-<eventId>-event-tees
//   scorecard    event-<eventId>-player-<golferId>-round-<n>-scorecard
//   player name  <golferId>
// <eventId> is the UUID in the event page's `data-event-id` attribute.

const GC_ENDPOINT = "https://www.golfchannel.com/graphql/golfchannel/scoring/v1";
const GC_HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Accept: "*/*",
  Origin: "https://www.golfchannel.com",
  Referer: "https://www.golfchannel.com/",
};

// Query text copied verbatim from golfchannel.com's own JS bundle.
const GQL_LAST_UPDATED = `query LastUpdated($id: ID) { LastUpdated(id: $id) { __typename id timestamp label type } }`;
const GQL_LEADERBOARD = `query Leaderboard($id: ID, $timestamp: Long) { Leaderboard(id: $id, timestamp: $timestamp) { __typename id currentRound lastUpdated refreshInterval rows { ...rows } timestamp } }
fragment rows on Rows { __typename ... on LeaderboardRow { ...leaderboardRow } ... on CutlineModule { ...cutlineModule } }
fragment leaderboardRow on LeaderboardRow { id currentRound golferId overallPar overallParEvenPar overallParUnderPar overallParInt position positionInt round1PlayerRoundScore { ...playerRoundScore } round1PlayerRoundTeeTime { ...playerRoundTeeTime } round2PlayerRoundScore { ...playerRoundScore } round2PlayerRoundTeeTime { ...playerRoundTeeTime } round3PlayerRoundScore { ...playerRoundScore } round3PlayerRoundTeeTime { ...playerRoundTeeTime } round4PlayerRoundScore { ...playerRoundScore } round4PlayerRoundTeeTime { ...playerRoundTeeTime } status totalStrokes winner sortOrder thruSort overallParSort totalStrokesSort currentRoundSort movementSort playerNameSort r1TotalStrokesSort r2TotalStrokesSort r3TotalStrokesSort r4TotalStrokesSort }
fragment playerRoundScore on PlayerRoundScore { __typename id completed golferId roundIn roundOut roundScore roundScoreEvenPar roundScoreUnderPar roundTotal roundTotalEvenPar roundTotalUnderPar thru thruHoleNumber }
fragment playerRoundTeeTime on PlayerRoundTeeTime { __typename id courseId golferId groupNumber hole10Start teeTimeLocal teeTimeIso }
fragment cutlineModule on CutlineModule { __typename id cutline { cutPosition cutScore final text } }`;
const GQL_PLAYER = `query Player($id: ID, $timestamp: Long) { Player(id: $id, timestamp: $timestamp) { id amateur displayName firstInitial firstName lastName lastUpdated refreshInterval } }`;
const GQL_HOLES = Array.from({ length: 18 }, (_, i) => `hole${i + 1} { ...scorecardHole }`).join(" ");
const GQL_SCORECARD = `query Scorecard($id: ID, $timestamp: Long) { Scorecard(id: $id, timestamp: $timestamp) { id lastUpdated refreshInterval timestamp ${GQL_HOLES} } }
fragment scorecardHole on ScorecardHole { strokes }`;
const GQL_TEE_HOLES = Array.from({ length: 18 }, (_, i) => `hole${i + 1} { par yardage }`).join(" ");
const GQL_EVENT_TEES = `query EventTees($id: ID, $timestamp: Long) { EventTees(id: $id, timestamp: $timestamp) { __typename id round1Tees { ...roundTees } round2Tees { ...roundTees } round3Tees { ...roundTees } round4Tees { ...roundTees } round5Tees { ...roundTees } timestamp } }
fragment roundTees on RoundTees { courseColor courseId courseName roundNumber ${GQL_TEE_HOLES} }`;

// A GraphQL call: returns the parsed `data` object, throws on any failure.
export type GcFetcher = (operationName: string, query: string, variables: Record<string, unknown>) => Promise<any>;

export const gcFetch: GcFetcher = async (operationName, query, variables) => {
  const qs = new URLSearchParams({ operationName, variables: JSON.stringify(variables), query });
  const res = await fetch(`${GC_ENDPOINT}?${qs.toString()}`, { headers: GC_HEADERS, cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`golfchannel.com ${operationName} failed (${res.status})`);
  const json = await res.json();
  if (json?.errors?.length) throw new Error(`golfchannel.com ${operationName}: ${json.errors[0]?.message ?? "error"}`);
  if (!json?.data) throw new Error(`golfchannel.com ${operationName}: empty response`);
  return json.data;
};

// LastUpdated -> real query. Returns the query's payload (data[operationName]).
export async function gcQuery(f: GcFetcher, operationName: string, query: string, id: string): Promise<any> {
  const lu = await f("LastUpdated", GQL_LAST_UPDATED, { id });
  const timestamp = lu?.LastUpdated?.timestamp;
  if (timestamp === null || timestamp === undefined) throw new Error(`golfchannel.com: no timestamp for ${id}`);
  const data = await f(operationName, query, { id, timestamp });
  const payload = data?.[operationName];
  if (!payload) throw new Error(`golfchannel.com: ${operationName} returned nothing for ${id}`);
  return payload;
}

// ---- parsing helpers (pure) ------------------------------------------------

// "-3" -> -3, "E" -> 0, "+2" -> 2, "-" / null / garbage -> null.
export function parseGcToPar(s: unknown): number | null {
  if (typeof s === "number" && Number.isFinite(s)) return s;
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (t === "E") return 0;
  return /^[+-]?\d+$/.test(t) ? parseInt(t, 10) : null;
}

function parseGcThru(row: any): number | "F" | null {
  const t = row?.thru;
  if (t === "F") return "F";
  if (typeof t === "string" && /^\d+$/.test(t)) return parseInt(t, 10);
  if (typeof t === "number") return t;
  return null;
}

// "12:20 PM" -> "12:20" (the bare format DgEuroPlayerRow.teetime documents).
function bareTeeTime(local: unknown): string | null {
  if (typeof local !== "string") return null;
  const m = local.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${parseInt(m[1], 10)}:${m[2]}` : null;
}

export type GcLeaderboardRow = {
  golferId: string;
  position: string | null;
  overallParInt: number | null;
  status: string | null;
  currentRound: number | null;
  rounds: Record<string, DgEuroRoundSummary>;
  teeTimesIso: Record<string, string>;
  teeTimesLocal: Record<string, string>;
  courseIds: Record<string, string>;
};

export function parseGcLeaderboard(payload: any): { currentRound: number | null; rows: GcLeaderboardRow[] } {
  const rows: GcLeaderboardRow[] = [];
  for (const r of payload?.rows ?? []) {
    if (!r || !r.golferId) continue; // CutlineModule and any other non-player row
    const rounds: Record<string, DgEuroRoundSummary> = {};
    const teeTimesIso: Record<string, string> = {};
    const teeTimesLocal: Record<string, string> = {};
    const courseIds: Record<string, string> = {};
    for (let n = 1; n <= 4; n++) {
      const sc = r[`round${n}PlayerRoundScore`];
      if (sc) {
        rounds[String(n)] = {
          scoreToPar: parseGcToPar(sc.roundScore),
          thru: parseGcThru(sc),
          strokes: typeof sc.roundTotal === "number" ? sc.roundTotal : null,
        };
      }
      const tt = r[`round${n}PlayerRoundTeeTime`];
      if (tt?.teeTimeIso) teeTimesIso[String(n)] = tt.teeTimeIso;
      if (tt?.teeTimeLocal) teeTimesLocal[String(n)] = tt.teeTimeLocal;
      if (tt?.courseId) courseIds[String(n)] = String(tt.courseId);
    }
    rows.push({
      golferId: String(r.golferId),
      position: typeof r.position === "string" ? r.position : null,
      overallParInt: typeof r.overallParInt === "number" ? r.overallParInt : parseGcToPar(r.overallPar),
      status: typeof r.status === "string" ? r.status : null,
      currentRound: typeof r.currentRound === "number" ? r.currentRound : null,
      rounds, teeTimesIso, teeTimesLocal, courseIds,
    });
  }
  const cr = typeof payload?.currentRound === "number" ? payload.currentRound : null;
  return { currentRound: cr, rows };
}

// EventTees -> the model's `scorecard` shape {courseId: {"1".."18": {par, yardage}}}.
export function parseGcEventTees(payload: any): Record<string, Record<string, { par: number; yardage: number | null }>> {
  const out: Record<string, Record<string, { par: number; yardage: number | null }>> = {};
  for (let n = 1; n <= 5; n++) {
    const t = payload?.[`round${n}Tees`];
    if (!t?.courseId) continue;
    const course: Record<string, { par: number; yardage: number | null }> = {};
    for (let h = 1; h <= 18; h++) {
      const par = t[`hole${h}`]?.par;
      if (typeof par === "number") course[String(h)] = { par, yardage: typeof t[`hole${h}`]?.yardage === "number" ? t[`hole${h}`].yardage : null };
    }
    if (Object.keys(course).length > 0) out[String(t.courseId)] = course;
  }
  return out;
}

// Scorecard -> {"1".."18": strokes|null}.
export function parseGcScorecard(payload: any): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (let h = 1; h <= 18; h++) {
    const s = payload?.[`hole${h}`]?.strokes;
    out[String(h)] = typeof s === "number" ? s : null;
  }
  return out;
}

// ---- player names (cached) -------------------------------------------------

export type GcName = { first: string; last: string };
export type GcNameStore = {
  load(): Promise<Record<string, GcName>>;
  save(names: Record<string, GcName>): Promise<void>;
};

async function mapPool<T>(items: T[], concurrency: number, deadline: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length && Date.now() < deadline) {
      const item = items[i++];
      try { await fn(item); } catch { /* one failed lookup never blocks the rest */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}

// Leaderboard rows carry no names, so each golfer needs one Player lookup.
// Names never change, so they're stored (Redis) and only ever-missing ones are
// fetched - the first pass over a 156-player field takes a few seconds, every
// later pass costs nothing. A time budget means a slow pass fills in what it
// can and the next one finishes the rest, rather than failing the sync.
export async function resolveGcNames(f: GcFetcher, golferIds: string[], store: GcNameStore, budgetMs = 8000): Promise<Record<string, GcName>> {
  let names: Record<string, GcName> = {};
  try { names = (await store.load()) ?? {}; } catch { names = {}; }
  const missing = golferIds.filter((id) => !names[id]);
  if (missing.length === 0) return names;
  await mapPool(missing, 20, Date.now() + budgetMs, async (id) => {
    const p = await gcQuery(f, "Player", GQL_PLAYER, id);
    const first = String(p.firstName ?? "").trim();
    const last = String(p.lastName ?? "").trim();
    if (first || last) names[id] = { first, last };
  });
  try { await store.save(names); } catch { /* cache write failing only costs a refetch */ }
  return names;
}

// ---- the model -------------------------------------------------------------

function buildPlayerRow(r: GcLeaderboardRow, name: GcName, currentRound: number | null): DgEuroPlayerRow {
  const cr = currentRound ?? r.currentRound;
  const cur = cr ? r.rounds[String(cr)] : undefined;
  const display = `${name.first} ${name.last}`.trim();
  return {
    dgId: r.golferId,
    playerNum: r.golferId,
    rawName: `${name.last}, ${name.first}`,
    displayName: display,
    lastName: name.last,
    currentPos: r.position,
    currentScore: r.overallParInt,
    thru: cur ? cur.thru : null,
    today: cur ? cur.scoreToPar : null,
    teetime: cr ? bareTeeTime(r.teeTimesLocal[String(cr)]) : null,
    round: cr,
    courseCode: cr ? r.courseIds[String(cr)] ?? null : null,
    cutProb: null,
    teeTimesIso: r.teeTimesIso,
  };
}

export type GolfChannelModel = DgEuroLiveModel & {
  gcEventId: string;
  roundCourse: Record<string, Record<string, string>>; // playerNum -> round -> courseId, from each player's own tee time
  courseByRound: Record<string, string>; // round -> courseId, from EventTees
};

export function parseGcTeesCourseByRound(payload: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (let n = 1; n <= 5; n++) {
    const id = payload?.[`round${n}Tees`]?.courseId;
    if (id) out[String(n)] = String(id);
  }
  return out;
}

export async function fetchGolfChannelModel(eventId: string, store: GcNameStore, f: GcFetcher = gcFetch): Promise<GolfChannelModel> {
  const [lb, tees] = await Promise.all([
    gcQuery(f, "Leaderboard", GQL_LEADERBOARD, `event-${eventId}-leaderboard`),
    gcQuery(f, "EventTees", GQL_EVENT_TEES, `event-${eventId}-event-tees`).catch(() => null),
  ]);
  const parsed = parseGcLeaderboard(lb);
  const names = await resolveGcNames(f, parsed.rows.map((r) => r.golferId), store);

  const players: DgEuroPlayerRow[] = [];
  const roundSummary: Record<string, Record<string, DgEuroRoundSummary>> = {};
  const roundCourse: Record<string, Record<string, string>> = {};
  for (const r of parsed.rows) {
    const name = names[r.golferId];
    if (!name) continue; // name not resolved yet - picked up on a later pass
    players.push(buildPlayerRow(r, name, parsed.currentRound));
    roundSummary[r.golferId] = r.rounds;
    roundCourse[r.golferId] = r.courseIds;
  }
  return {
    gcEventId: eventId,
    players,
    currentRound: parsed.currentRound,
    eventName: null,
    eventFlag: "AUS",
    playerScores: {},
    scorecard: tees ? parseGcEventTees(tees) : {},
    roundSummary,
    partialHoles: true,
    roundCourse,
    courseByRound: tees ? parseGcTeesCourseByRound(tees) : {},
  };
}

// Fetches scorecards for just the (player, round) pairs asked for and merges
// them into model.playerScores, in the same shape the DataGolf blob uses
// ({playerNum: {round: {"1".."18": strokes, course_code}}}). A scorecard that
// fails to load is simply skipped - that bet waits for the next pass.
export async function loadGcHoleScores(
  model: GolfChannelModel,
  requests: { playerNum: string; round: number }[],
  f: GcFetcher = gcFetch,
  budgetMs = 8000,
): Promise<void> {
  const seen = new Set<string>();
  const todo = requests.filter((q) => {
    const k = `${q.playerNum}:${q.round}`;
    if (seen.has(k) || model.playerScores?.[q.playerNum]?.[String(q.round)]) return false;
    seen.add(k);
    return true;
  });
  await mapPool(todo, 12, Date.now() + budgetMs, async (q) => {
    const payload = await gcQuery(f, "Scorecard", GQL_SCORECARD, `event-${model.gcEventId}-player-${q.playerNum}-round-${q.round}-scorecard`);
    const holes = parseGcScorecard(payload);
    if (Object.values(holes).every((s) => s === null)) return; // not started - nothing to record
    const courses = Object.keys(model.scorecard);
    const candidates = [model.roundCourse?.[q.playerNum]?.[String(q.round)], model.courseByRound?.[String(q.round)], courses.length === 1 ? courses[0] : undefined];
    const course = candidates.find((c) => c && model.scorecard[c]) ?? null;
    if (!course) return;
    if (!model.playerScores[q.playerNum]) model.playerScores[q.playerNum] = {};
    model.playerScores[q.playerNum][String(q.round)] = { ...holes, course_code: course };
  });
}

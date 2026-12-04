import { NextRequest, NextResponse } from "next/server";
import { fetchGolfChannelModel, loadGcHoleScores, GcName } from "../../../lib/golfChannel";
import { fetchDgEuroLiveModel, findDgEuroPlayerMatch, computeDgEuroRoundStats, dgEuroRoundsPlayed } from "../../../lib/dgEuroLiveModel";

export const maxDuration = 60;

// Temporary read-only probe: tests, FROM VERCEL'S SERVERS (not a browser, not
// the dev sandbox), which public score feeds respond to a plain server-side
// GET, and what shape they return. Built for events DataGolf's live-model page
// doesn't cover (e.g. the Capital.com / ISPS Handa Australian Open week) -
// europeantour.com itself is Akamai-blocked (see lib/dpwt.ts).
//
// - /api/debug-live-sources                 -> status/size/preview for every
//                                              candidate below, plus a short
//                                              summary when the body is JSON
// - /api/debug-live-sources?event=australian -> also looks for an event whose
//                                              name matches (case-insensitive)
//                                              in any JSON "events" array and
//                                              reports whether competitors carry
//                                              per-hole linescores
// - /api/debug-live-sources?url=https://...  -> probe one extra URL (host must be
//                                              on ALLOWED_HOSTS below)
//
// - /api/debug-live-sources?dump=1&event=australian&player=Niemann
//                                           -> raw (trimmed) JSON for ONE player
//                                              from ESPN's scoreboard + leaderboard
//                                              feeds, plus ESPN's core API
//                                              linescores/status for that player,
//                                              to see whether hole-by-hole scores
//                                              and "thru" are available
//
// - /api/debug-live-sources?scan=https://www.golfaustralia.com.au/leaderboard
//                                           -> fetches that page (allowed hosts
//                                              only) and lists every script/iframe
//                                              URL plus any URL-looking string that
//                                              mentions leaderboard/scoring/live/
//                                              api/json/feed - i.e. where the page
//                                              gets its live scores from
//
// - /api/debug-live-sources?ctx=https://...&q=regex
//                                           -> up to n (default 12, max 30) snippets of
//                                              +-w chars (default 250, max 3000) of that
//                                              page/script around matches of q
// - /api/debug-live-sources?raw=https://...&max=6000
//                                           -> first max chars of that URL's body
// - /api/debug-live-sources?gql=https://www.golfchannel.com/graphql/golfchannel/scoring/v1
//                                           -> POSTs a GraphQL schema-introspection
//                                              query (or &query=... to send your own)
//                                              and reports what the server says
//
// - /api/debug-live-sources?gqlflow=1[&event=<golfchannel event uuid>]
//                                           -> replays, step by step, the same GraphQL
//                                              calls golfchannel.com's own leaderboard
//                                              widget makes (query text copied verbatim
//                                              from their published JS): LastUpdated ->
//                                              Leaderboard. Tries a few request
//                                              formats and reports which one the server
//                                              accepts.
//
// - /api/debug-live-sources?gqlflow2=1[&event=<uuid>]
//                                           -> same Golf Channel calls over the request
//                                              format that worked (GET), then for 3
//                                              sample players (leader, one mid-round, one
//                                              not started): Player (name), Scorecard
//                                              (hole-by-hole strokes) for the current and
//                                              previous round, each with and without the
//                                              LastUpdated timestamp; plus EventTees
//                                              (par per hole)
//
// Nothing here is parsed into app data; it only reports what came back. Delete
// once a real integration exists.
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const CANDIDATES = [
  "https://site.api.espn.com/apis/site/v2/sports/golf/eur/scoreboard",
  "https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard?league=eur",
  "https://sports.core.api.espn.com/v2/sports/golf/leagues/eur/events?limit=5",
  "https://www.golfchannel.com/dp-world-tour/2027/capital-com-australian-open",
  "https://www.golfaustralia.com.au/leaderboard",
  "https://www.espn.com/golf/leaderboard/_/tour/eur",
];

const ALLOWED_HOSTS = new Set([
  "site.api.espn.com",
  "site.web.api.espn.com",
  "sports.core.api.espn.com",
  "www.espn.com",
  "www.golfchannel.com",
  "assets.golfchannel.com",
  "www.golfaustralia.com.au",
  "golf.org.au",
  "pga.org.au",
  "www.pga.org.au",
]);

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json,text/html;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

function keysOf(v: any, max = 40): string[] | null {
  return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).slice(0, max) : null;
}

function summarizeJson(json: any, eventQuery: string | null) {
  const out: any = { topKeys: keysOf(json) };
  const events: any[] = Array.isArray(json?.events) ? json.events : Array.isArray(json?.items) ? json.items : [];
  if (events.length) {
    out.eventCount = events.length;
    out.events = events.slice(0, 12).map((e: any) => ({
      id: e?.id ?? null,
      name: e?.name ?? e?.shortName ?? null,
      date: e?.date ?? null,
      status: e?.status?.type?.description ?? e?.status?.type?.name ?? null,
      hasCompetitions: Array.isArray(e?.competitions),
    }));
    if (eventQuery) {
      const re = new RegExp(eventQuery, "i");
      const hit = events.find((e: any) => re.test(`${e?.name ?? ""} ${e?.shortName ?? ""}`));
      if (hit) {
        const comp = hit?.competitions?.[0];
        const first = comp?.competitors?.[0];
        out.matchedEvent = {
          id: hit.id,
          name: hit.name,
          status: hit?.status?.type?.description ?? null,
          competitorCount: comp?.competitors?.length ?? 0,
          firstCompetitorKeys: keysOf(first),
          firstCompetitorName: first?.athlete?.displayName ?? first?.displayName ?? null,
          firstRoundKeys: keysOf(first?.linescores?.[0]),
          // True if each round carries its own nested linescores (i.e. hole-by-hole).
          hasPerHoleLinescores: Array.isArray(first?.linescores?.[0]?.linescores),
          perHoleSample: first?.linescores?.[0]?.linescores?.slice(0, 3) ?? null,
        };
      } else {
        out.matchedEvent = `no event name matching /${eventQuery}/i in this feed`;
      }
    }
  }
  return out;
}

async function probe(url: string, eventQuery: string | null) {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(12000) });
    const text = await res.text();
    const contentType = res.headers.get("content-type") || "";
    const result: any = {
      url,
      status: res.status,
      ok: res.ok,
      contentType,
      bytes: text.length,
      ms: Date.now() - started,
      blockedByAkamai: /errors\.edgesuite\.net|Access Denied/i.test(text.slice(0, 2000)),
      preview: text.slice(0, 400).replace(/\s+/g, " "),
    };
    if (contentType.includes("json") || text.trimStart().startsWith("{")) {
      try {
        result.json = summarizeJson(JSON.parse(text), eventQuery);
      } catch (e: any) {
        result.jsonParseError = String(e?.message || e);
      }
    }
    return result;
  } catch (e: any) {
    return { url, error: String(e?.message || e), ms: Date.now() - started };
  }
}

async function getJson(url: string): Promise<{ status: number; json: any | null; error?: string }> {
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(12000) });
    const text = await res.text();
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      return { status: res.status, json: null, error: `not JSON: ${text.slice(0, 200).replace(/\s+/g, " ")}` };
    }
  } catch (e: any) {
    return { status: 0, json: null, error: String(e?.message || e) };
  }
}

function trim(v: any, max: number): string {
  const s = JSON.stringify(v, null, 1) ?? "null";
  return s.length > max ? s.slice(0, max) + `... [truncated, ${s.length} chars total]` : s;
}

function findCompetitor(json: any, eventRe: RegExp, playerRe: RegExp | null) {
  const ev = (json?.events || []).find((e: any) => eventRe.test(`${e?.name ?? ""} ${e?.shortName ?? ""}`));
  const comps: any[] = ev?.competitions?.[0]?.competitors || [];
  const comp = playerRe ? comps.find((c) => playerRe.test(c?.athlete?.displayName ?? c?.athlete?.fullName ?? "")) : comps[0];
  return { ev, comp };
}

// ---- Golf Channel scoring GraphQL (query text copied verbatim from their JS bundle) ----
const GC_ENDPOINT = "https://www.golfchannel.com/graphql/golfchannel/scoring/v1";
const GC_DEFAULT_EVENT = "000001a2-0e7d-dd63-a9ff-affda0260000"; // Capital.com Australian Open, from the page's data-event-id

const GQL_LAST_UPDATED = `query LastUpdated($id: ID) { LastUpdated(id: $id) { __typename id timestamp label type } }`;
const GQL_LEADERBOARD = `query Leaderboard($id: ID, $timestamp: Long) { Leaderboard(id: $id, timestamp: $timestamp) { __typename id currentRound lastUpdated refreshInterval rows { ...rows } timestamp } }
fragment rows on Rows { __typename ... on LeaderboardRow { ...leaderboardRow } ... on CutlineModule { ...cutlineModule } }
fragment leaderboardRow on LeaderboardRow { id currentRound golferId overallPar overallParEvenPar overallParUnderPar overallParInt position positionInt round1PlayerRoundScore { ...playerRoundScore } round1PlayerRoundTeeTime { ...playerRoundTeeTime } round2PlayerRoundScore { ...playerRoundScore } round2PlayerRoundTeeTime { ...playerRoundTeeTime } round3PlayerRoundScore { ...playerRoundScore } round3PlayerRoundTeeTime { ...playerRoundTeeTime } round4PlayerRoundScore { ...playerRoundScore } round4PlayerRoundTeeTime { ...playerRoundTeeTime } status totalStrokes winner sortOrder thruSort overallParSort totalStrokesSort currentRoundSort movementSort playerNameSort r1TotalStrokesSort r2TotalStrokesSort r3TotalStrokesSort r4TotalStrokesSort }
fragment playerRoundScore on PlayerRoundScore { __typename id completed golferId roundIn roundOut roundScore roundScoreEvenPar roundScoreUnderPar roundTotal roundTotalEvenPar roundTotalUnderPar thru thruHoleNumber }
fragment playerRoundTeeTime on PlayerRoundTeeTime { __typename id courseId golferId groupNumber hole10Start teeTimeLocal teeTimeIso }
fragment cutlineModule on CutlineModule { __typename id cutline { cutPosition cutScore final text } }`;

const GC_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_HEADERS["User-Agent"],
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://www.golfchannel.com",
  Referer: "https://www.golfchannel.com/dp-world-tour/2027/capital-com-australian-open",
};

type GcVariant = { name: string; run: (op: string, doc: string, vars: any) => Promise<{ status: number; text: string }> };

async function gcPost(body: any, accept: string, contentType = "application/json") {
  const res = await fetch(GC_ENDPOINT, {
    method: "POST",
    headers: { ...GC_HEADERS, "Content-Type": contentType, Accept: accept },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, text: await res.text() };
}

const GC_VARIANTS: GcVariant[] = [
  { name: "POST {operationName,variables,query}", run: (op, doc, vars) => gcPost({ operationName: op, variables: vars, query: doc }, "*/*") },
  { name: "POST [ {operationName,variables,query} ] (batched)", run: (op, doc, vars) => gcPost([{ operationName: op, variables: vars, query: doc }], "*/*") },
  {
    name: "GET ?operationName&variables&query",
    run: async (op, doc, vars) => {
      const qs = new URLSearchParams({ operationName: op, variables: JSON.stringify(vars), query: doc });
      const res = await fetch(`${GC_ENDPOINT}?${qs.toString()}`, { headers: { ...GC_HEADERS, Accept: "*/*" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      return { status: res.status, text: await res.text() };
    },
  },
  { name: "POST {query,variables} Accept json", run: (op, doc, vars) => gcPost({ query: doc, variables: vars }, "application/json") },
];

function gcParse(text: string): any {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j) ? j[0] : j;
  } catch {
    return null;
  }
}

async function gqlFlow(eventId: string) {
  const out: any = { eventId, transport: [] as any[] };
  const lastUpdatedId = `event-${eventId}-leaderboard`;
  let working: GcVariant | null = null;
  let lastUpdated: any = null;

  for (const v of GC_VARIANTS) {
    try {
      const r = await v.run("LastUpdated", GQL_LAST_UPDATED, { id: lastUpdatedId });
      const j = gcParse(r.text);
      out.transport.push({ variant: v.name, status: r.status, body: r.text.slice(0, 300) });
      if (!working && j?.data?.LastUpdated) {
        working = v;
        lastUpdated = j.data.LastUpdated;
      }
    } catch (e: any) {
      out.transport.push({ variant: v.name, error: String(e?.message || e) });
    }
  }

  if (!working) {
    out.result = "No request format returned LastUpdated data - see transport[] for what the server said to each.";
    return out;
  }
  out.workingVariant = working.name;
  out.lastUpdated = lastUpdated;

  const ts = lastUpdated.timestamp;
  const tsVar = typeof ts === "string" && /^\d+$/.test(ts) ? Number(ts) : ts;
  try {
    const r = await working.run("Leaderboard", GQL_LEADERBOARD, { id: lastUpdatedId, timestamp: tsVar });
    const j = gcParse(r.text);
    const lb = j?.data?.Leaderboard;
    out.leaderboard = {
      status: r.status,
      errors: j?.errors ?? null,
      currentRound: lb?.currentRound ?? null,
      lastUpdated: lb?.lastUpdated ?? null,
      refreshInterval: lb?.refreshInterval ?? null,
      rowCount: lb?.rows?.length ?? 0,
      rowTypes: Array.from(new Set((lb?.rows || []).map((x: any) => x?.__typename))),
      firstRowsRaw: lb ? trim((lb.rows || []).slice(0, 4), 5000) : r.text.slice(0, 500),
    };
  } catch (e: any) {
    out.leaderboard = { error: String(e?.message || e) };
  }
  return out;
}

const GQL_PLAYER = `query Player($id: ID, $timestamp: Long) { Player(id: $id, timestamp: $timestamp) { id amateur displayName firstInitial firstName lastName lastUpdated refreshInterval } }`;
const GQL_HOLES = Array.from({ length: 18 }, (_, i) => `hole${i + 1} { ...scorecardHole }`).join(" ");
const GQL_SCORECARD = `query Scorecard($id: ID, $timestamp: Long) { Scorecard(id: $id, timestamp: $timestamp) { id lastUpdated refreshInterval timestamp ${GQL_HOLES} } }
fragment scorecardHole on ScorecardHole { strokes }`;
const GQL_TEE_HOLES = Array.from({ length: 18 }, (_, i) => `hole${i + 1} { par yardage }`).join(" ");
const GQL_EVENT_TEES = `query EventTees($id: ID, $timestamp: Long) { EventTees(id: $id, timestamp: $timestamp) { __typename id round1Tees { ...roundTees } round2Tees { ...roundTees } round3Tees { ...roundTees } round4Tees { ...roundTees } round5Tees { ...roundTees } timestamp } }
fragment roundTees on RoundTees { courseColor courseId courseName roundNumber ${GQL_TEE_HOLES} }`;

async function gcGet(op: string, doc: string, vars: any): Promise<any> {
  try {
    const qs = new URLSearchParams({ operationName: op, variables: JSON.stringify(vars), query: doc });
    const res = await fetch(`${GC_ENDPOINT}?${qs.toString()}`, { headers: { ...GC_HEADERS, Accept: "*/*" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    const j = gcParse(text);
    return j ?? { parseError: text.slice(0, 300), status: res.status };
  } catch (e: any) {
    return { fetchError: String(e?.message || e) };
  }
}

// LastUpdated -> query, and the same query with no timestamp, to see whether the timestamp is required.
async function gcWithAndWithoutTs(op: string, doc: string, id: string) {
  const lu = await gcGet("LastUpdated", GQL_LAST_UPDATED, { id });
  const ts = lu?.data?.LastUpdated?.timestamp ?? null;
  const [withTs, noTs] = await Promise.all([
    ts != null ? gcGet(op, doc, { id, timestamp: ts }) : Promise.resolve({ skipped: "LastUpdated returned no timestamp", lastUpdatedRaw: lu }),
    gcGet(op, doc, { id }),
  ]);
  return { id, lastUpdated: lu?.data?.LastUpdated ?? lu, withTs, noTs };
}

async function gqlFlow2(eventId: string) {
  const out: any = { eventId };
  const lbId = `event-${eventId}-leaderboard`;
  const lu = await gcGet("LastUpdated", GQL_LAST_UPDATED, { id: lbId });
  const ts = lu?.data?.LastUpdated?.timestamp;
  const lb = await gcGet("Leaderboard", GQL_LEADERBOARD, { id: lbId, timestamp: ts });
  const board = lb?.data?.Leaderboard;
  if (!board) return { ...out, error: "Leaderboard call failed", raw: trim(lb, 1500) };
  const rows: any[] = (board.rows || []).filter((r: any) => r?.__typename === "LeaderboardRow");
  const cur: number = board.currentRound || 1;
  out.currentRound = cur;
  out.rowCount = rows.length;
  const key = `round${cur}PlayerRoundScore`;
  const mid = rows.find((r) => r[key] && r[key].thru && r[key].thru !== "F" && !r[key].completed);
  const notStarted = rows.find((r) => !r[key] || r[key].thru == null);
  const picks = Array.from(new Set([rows[0], mid, notStarted].filter(Boolean)));

  out.players = await Promise.all(
    picks.map(async (r: any) => {
      const g = r.golferId;
      const rounds = cur > 1 ? [cur, cur - 1] : [cur];
      const [player, ...cards] = await Promise.all([
        gcWithAndWithoutTs("Player", GQL_PLAYER, g),
        ...rounds.map((n) => gcWithAndWithoutTs("Scorecard", GQL_SCORECARD, `event-${eventId}-player-${g}-round-${n}-scorecard`)),
      ]);
      return {
        golferId: g,
        position: r.position,
        overallPar: r.overallPar,
        thisRound: { thru: r[key]?.thru ?? null, completed: r[key]?.completed ?? null, roundScore: r[key]?.roundScore ?? null },
        player: trim(player, 1800),
        scorecards: cards.map((c, i) => ({ round: rounds[i], raw: trim(c, 2600) })),
      };
    }),
  );

  out.eventTees = trim(await gcWithAndWithoutTs("EventTees", GQL_EVENT_TEES, `event-${eventId}-event-tees`), 4500);
  return out;
}

async function dump(eventQuery: string, playerQuery: string | null) {
  const eventRe = new RegExp(eventQuery, "i");
  const playerRe = playerQuery ? new RegExp(playerQuery, "i") : null;
  const out: any = { eventQuery, playerQuery };

  const sb = await getJson("https://site.api.espn.com/apis/site/v2/sports/golf/eur/scoreboard");
  const sbHit = findCompetitor(sb.json, eventRe, playerRe);
  out.scoreboard = { status: sb.status, eventId: sbHit.ev?.id ?? null, competitorId: sbHit.comp?.id ?? null, competitorRaw: sbHit.comp ? trim(sbHit.comp, 5000) : "no match" };

  const lb = await getJson("https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard?league=eur");
  const lbHit = findCompetitor(lb.json, eventRe, playerRe);
  out.leaderboard = { status: lb.status, competitorId: lbHit.comp?.id ?? null, competitorRaw: lbHit.comp ? trim(lbHit.comp, 5000) : "no match" };

  const eventId = sbHit.ev?.id ?? lbHit.ev?.id;
  const compId = sbHit.comp?.id ?? lbHit.comp?.id;
  if (eventId && compId) {
    const base = `https://sports.core.api.espn.com/v2/sports/golf/leagues/eur/events/${eventId}/competitions/${eventId}/competitors/${compId}`;
    const [ls, st, sc] = await Promise.all([getJson(`${base}/linescores`), getJson(`${base}/status`), getJson(`${base}/scorecards`)]);
    out.core = {
      base,
      linescores: { status: ls.status, error: ls.error, raw: trim(ls.json, 6000) },
      status: { status: st.status, error: st.error, raw: trim(st.json, 3000) },
      scorecards: { status: sc.status, error: sc.error, raw: trim(sc.json, 3000) },
    };
  } else {
    out.core = "skipped - no event/competitor id found";
  }
  return out;
}

// ?compare=<golfchannel event UUID | golfchannel event page URL>[&n=20][&all=1]
// Runs DataGolf's DP World Tour scrape and Golf Channel side by side on the
// same live event and reports every disagreement (leaderboard totals, thru,
// round scores, hole strokes, par), plus how long each source took.
async function compareSources(idOrUrl: string, sampleN: number, all: boolean) {
  const out: any = {};
  let eventId = idOrUrl;
  if (/^https?:/.test(idOrUrl)) {
    const res = await fetch(idOrUrl, { headers: BROWSER_HEADERS, cache: "no-store", signal: AbortSignal.timeout(15000) });
    const html = await res.text();
    // A tournament page can hold SEVERAL data-event-id values (scores ticker, other events),
    // so the first match is not reliably this page's event. Check each candidate's course
    // name (from EventTees) against the page text and pick the one that matches.
    const ids = Array.from(new Set(Array.from(html.matchAll(/data-event-id="([0-9a-f-]{36})"/gi)).map((x) => x[1])));
    out.pageStatus = res.status;
    if (ids.length === 0) return { error: "no data-event-id found on that page", pageStatus: res.status, bytes: html.length };
    const lowerHtml = html.toLowerCase();
    const candidates: any[] = [];
    for (const id of ids.slice(0, 8)) {
      try {
        const lu = await gcGet("LastUpdated", GQL_LAST_UPDATED, { id: `event-${id}-event-tees` });
        const ts = lu?.data?.LastUpdated?.timestamp;
        const t = await gcGet("EventTees", GQL_EVENT_TEES, { id: `event-${id}-event-tees`, timestamp: ts });
        const tees = t?.data?.EventTees;
        const courseName = tees?.round1Tees?.courseName ?? tees?.round2Tees?.courseName ?? null;
        const words = String(courseName ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 3);
        const nameOnPage = !!courseName && words.length > 0 && words.every((w) => lowerHtml.includes(w));
        candidates.push({ id, courseName, courseNameOnPage: nameOnPage });
      } catch (e: any) {
        candidates.push({ id, error: String(e?.message || e) });
      }
    }
    out.candidates = candidates;
    const pick = candidates.filter((c) => c.courseNameOnPage);
    if (pick.length !== 1) return { ...out, error: pick.length === 0 ? "no candidate's course name appears on the page - pass the right id as ?compare=<uuid>" : "several candidates match - pass one as ?compare=<uuid>" };
    eventId = pick[0].id;
  }
  out.gcEventId = eventId;

  const t0 = Date.now();
  const dgP = fetchDgEuroLiveModel().then((m) => ({ m, ms: Date.now() - t0 })).catch((e) => ({ m: null, ms: Date.now() - t0, err: String(e?.message || e) }));
  let cache: Record<string, GcName> = {};
  const t1 = Date.now();
  const gcP = fetchGolfChannelModel(eventId, { load: async () => cache, save: async (n) => { cache = n; } }).then((m) => ({ m, ms: Date.now() - t1 })).catch((e) => ({ m: null, ms: Date.now() - t1, err: String(e?.message || e) }));
  const [dg, gc]: any[] = await Promise.all([dgP, gcP]);
  out.timing = { datagolfMs: dg.ms, golfChannelMs: gc.ms };
  if (!dg.m || !gc.m) return { ...out, datagolfError: dg.err, golfChannelError: gc.err };

  out.event = { datagolf: dg.m.eventName, datagolfPlayers: dg.m.players.length, golfChannelPlayers: gc.m.players.length, datagolfRound: dg.m.currentRound, golfChannelRound: gc.m.currentRound };

  const pairs: { g: any; d: any }[] = [];
  const onlyGc: string[] = [];
  const nameMismatch: string[] = [];
  for (const g of gc.m.players) {
    const d = findDgEuroPlayerMatch(g.displayName, dg.m.players);
    if (!d) { onlyGc.push(g.displayName); continue; }
    if (d.displayName.toLowerCase() !== g.displayName.toLowerCase()) nameMismatch.push(`${g.displayName} ~ ${d.displayName}`);
    pairs.push({ g, d });
  }
  const matchedD = new Set(pairs.map((x) => x.d.playerNum));
  out.onlyInGolfChannel = onlyGc;
  out.onlyInDataGolf = dg.m.players.filter((p: any) => !matchedD.has(p.playerNum)).map((p: any) => p.displayName);
  out.fuzzyNameMatches = nameMismatch;

  const diffs: string[] = [];
  let totalAgree = 0, thruAgree = 0, thruCompared = 0, gcAhead = 0, dgAhead = 0;
  for (const { g, d } of pairs) {
    if (g.currentScore === d.currentScore) totalAgree++; else diffs.push(`${g.displayName}: total GC ${g.currentScore} vs DG ${d.currentScore}`);
    const gt = g.thru === "F" ? 18 : typeof g.thru === "number" ? g.thru : null;
    const dt = d.thru === "F" ? 18 : typeof d.thru === "number" ? d.thru : null;
    if (g.round === d.round) {
      thruCompared++;
      if (gt === dt) thruAgree++;
      else if ((gt ?? 0) > (dt ?? 0)) gcAhead++; else dgAhead++;
    }
  }
  out.leaderboard = { compared: pairs.length, totalToParAgree: totalAgree, sameRoundCompared: thruCompared, thruAgree, golfChannelAheadByThru: gcAhead, datagolfAheadByThru: dgAhead, firstDisagreements: diffs.slice(0, 25) };

  const sample = (all ? pairs : pairs.slice(0, sampleN));
  const rounds = Array.from({ length: gc.m.currentRound ?? 1 }, (_, i) => i + 1);
  const reqs = sample.flatMap(({ g }) => rounds.map((r) => ({ playerNum: g.playerNum, round: r })));
  const t2 = Date.now();
  await loadGcHoleScores(gc.m, reqs, undefined, 40000);
  out.timing.golfChannelScorecardsMs = Date.now() - t2;
  out.timing.scorecardRequests = reqs.length;

  let holesCompared = 0, holeMismatch = 0, parMismatch = 0, missingDgRound = 0, missingGcRound = 0, roundScoreAgree = 0, roundScoreCompared = 0;
  const holeDiffs: string[] = [];
  for (const { g, d } of sample) {
    const dgRounds = dgEuroRoundsPlayed(dg.m, d.playerNum);
    for (const r of rounds) {
      const gr = gc.m.playerScores[g.playerNum]?.[String(r)];
      const dr = dg.m.playerScores?.[d.playerNum]?.[String(r)];
      if (gr && !dr) { missingDgRound++; continue; }
      if (dr && !gr) { missingGcRound++; continue; }
      if (!gr || !dr) continue;
      for (let h = 1; h <= 18; h++) {
        const a = gr[String(h)], b = dr[String(h)];
        const an = typeof a === "number" ? a : null, bn = typeof b === "number" ? b : null;
        if (an === null && bn === null) continue;
        holesCompared++;
        if (an !== bn) { holeMismatch++; if (holeDiffs.length < 25) holeDiffs.push(`${g.displayName} R${r} H${h}: GC ${an} vs DG ${bn}`); }
        const pa = gc.m.scorecard[gr.course_code]?.[String(h)]?.par;
        const pb = dg.m.scorecard?.[dr.course_code]?.[String(h)]?.par;
        if (pa !== undefined && pb !== undefined && Number(pa) !== Number(pb)) parMismatch++;
      }
      const sa = computeDgEuroRoundStats(gc.m, g.playerNum, r), sb = computeDgEuroRoundStats(dg.m, d.playerNum, r);
      if (sa && sb) { roundScoreCompared++; if (sa.scoreToPar === sb.scoreToPar && sa.thru === sb.thru) roundScoreAgree++; }
    }
    void dgRounds;
  }
  out.holes = { playersSampled: sample.length, holesCompared, holeStrokeMismatches: holeMismatch, parMismatches: parMismatch, roundsOnlyGolfChannelHas: missingDgRound, roundsOnlyDataGolfHas: missingGcRound, roundScoreAndThruAgree: `${roundScoreAgree}/${roundScoreCompared}`, firstMismatches: holeDiffs };
  return out;
}

// ?gcschedule=1[&schedule=<url>][&year=2027][&from=0&n=60]
// Reads Golf Channel's DP World Tour schedule page, then each event page, and lists every
// data-event-id on each page WITH CONTEXT (position, repeat count, surrounding markup, and
// what the Leaderboard returns for it) so the page's OWN id can be told apart from ticker ids.
async function scanSchedule(schedule: string, year: string, from: number, n: number, explicitSlugs: string[] = []) {
  const hdr = { ...BROWSER_HEADERS };
  const res = explicitSlugs.length ? null : await fetch(schedule, { headers: hdr, cache: "no-store", signal: AbortSignal.timeout(15000) });
  const html = res ? await res.text() : "";
  const slugs = explicitSlugs.length ? explicitSlugs.map((x) => (x.includes("/") ? x : `${year}/${x}`)) : Array.from(new Set(Array.from(html.matchAll(new RegExp(`/dp-world-tour/(\\d{4})/([a-z0-9-]+)`, "gi"))).map((m) => `${m[1]}/${m[2]}`)))
    .filter((x) => x.startsWith(year + "/") || year === "all");
  const slice = slugs.slice(from, from + n);
  const events: any[] = new Array(slice.length);
  let next = 0;
  const worker = async () => {
    while (next < slice.length) {
      const i = next++;
      const url = `https://www.golfchannel.com/dp-world-tour/${slice[i]}`;
      try {
        const r = await fetch(url, { headers: hdr, cache: "no-store", signal: AbortSignal.timeout(15000) });
        const h = await r.text();
        const title = (h.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "").trim();
        const dates = (h.match(/([A-Z][a-z]+ \d{1,2} \u2013 \d{1,2}, \d{4}[^<]{0,80})/)?.[1] ?? "").trim();
        const ids: Record<string, { count: number; firstPct: number; ctx: string }> = {};
        for (const m of h.matchAll(/(?<!\[)data-event-id="([0-9a-f-]{36})"/gi)) {
          const id = m[1];
          if (!ids[id]) {
            const at = m.index ?? 0;
            ids[id] = { count: 0, firstPct: Math.round((at / h.length) * 100), ctx: h.slice(Math.max(0, at - 140), at + 40).replace(/\s+/g, " ") };
          }
          ids[id].count++;
        }
        const cands: any[] = [];
        for (const [id, info] of Object.entries(ids).slice(0, 6)) {
          let lbInfo: any = null;
          try {
            const lu = await gcGet("LastUpdated", GQL_LAST_UPDATED, { id: `event-${id}-leaderboard` });
            const ts = lu?.data?.LastUpdated?.timestamp;
            const lb = await gcGet("Leaderboard", GQL_LEADERBOARD, { id: `event-${id}-leaderboard`, timestamp: ts });
            const L = lb?.data?.Leaderboard;
            lbInfo = L ? { players: (L.rows || []).filter((x: any) => x?.golferId).length, currentRound: L.currentRound } : { empty: true };
          } catch (e: any) { lbInfo = { error: String(e?.message || e).slice(0, 80) }; }
          cands.push({ id, ...info, leaderboard: lbInfo });
        }
        events[i] = { slug: slice[i], status: r.status, title, dates, candidates: cands };
      } catch (e: any) {
        events[i] = { slug: slice[i], error: String(e?.message || e) };
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { schedulePageStatus: res?.status ?? "not fetched (explicit slugs)", totalSlugsFound: slugs.length, from, returned: slice.length, allSlugs: slugs, events };
}

export async function GET(req: NextRequest) {
  const noStoreHeaders = { "Cache-Control": "no-store, no-cache, must-revalidate" };
  const eventQuery = req.nextUrl.searchParams.get("event");
  const extra = req.nextUrl.searchParams.get("url");

  const allowed = (u: string): URL | null => {
    try {
      const p = new URL(u);
      return p.protocol === "https:" && ALLOWED_HOSTS.has(p.hostname) ? p : null;
    } catch {
      return null;
    }
  };

  if (req.nextUrl.searchParams.get("gcschedule")) {
    const sp = req.nextUrl.searchParams;
    try {
      return NextResponse.json(await scanSchedule(sp.get("schedule") || "https://www.golfchannel.com/dp-world-tour/schedule", sp.get("year") || "2027", Number(sp.get("from")) || 0, Math.min(Number(sp.get("n")) || 60, 80), (sp.get("slugs") || "").split(",").map((x) => x.trim()).filter(Boolean)), { headers: noStoreHeaders });
    } catch (e: any) {
      return NextResponse.json({ error: String(e?.message || e) }, { status: 500, headers: noStoreHeaders });
    }
  }

  const compare = req.nextUrl.searchParams.get("compare");
  if (compare) {
    const n = Math.min(Number(req.nextUrl.searchParams.get("n")) || 20, 80);
    try {
      return NextResponse.json(await compareSources(compare, n, !!req.nextUrl.searchParams.get("all")), { headers: noStoreHeaders });
    } catch (e: any) {
      return NextResponse.json({ error: String(e?.message || e) }, { status: 500, headers: noStoreHeaders });
    }
  }

  if (req.nextUrl.searchParams.get("gqlflow2")) {
    return NextResponse.json(await gqlFlow2(req.nextUrl.searchParams.get("event") || GC_DEFAULT_EVENT), { headers: noStoreHeaders });
  }

  if (req.nextUrl.searchParams.get("gqlflow")) {
    return NextResponse.json(await gqlFlow(req.nextUrl.searchParams.get("event") || GC_DEFAULT_EVENT), { headers: noStoreHeaders });
  }

  const ctx = req.nextUrl.searchParams.get("ctx");
  if (ctx) {
    if (!allowed(ctx)) return NextResponse.json({ error: "Host not allowed or invalid url", allowed: Array.from(ALLOWED_HOSTS) }, { status: 400, headers: noStoreHeaders });
    try {
      const re = new RegExp(req.nextUrl.searchParams.get("q") || "graphql|bsp-leaderboard", "gi");
      const res = await fetch(ctx, { headers: BROWSER_HEADERS, cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000) });
      const html = await res.text();
      const w = Math.min(Number(req.nextUrl.searchParams.get("w")) || 250, 3000);
      const maxHits = Math.min(Number(req.nextUrl.searchParams.get("n")) || 12, 30);
      const snippets: string[] = [];
      for (const m of html.matchAll(re)) {
        const i = m.index ?? 0;
        snippets.push(html.slice(Math.max(0, i - w), i + w).replace(/\s+/g, " "));
        if (snippets.length >= maxHits) break;
      }
      return NextResponse.json({ url: ctx, status: res.status, bytes: html.length, matches: snippets.length, snippets }, { headers: noStoreHeaders });
    } catch (e: any) {
      return NextResponse.json({ url: ctx, error: String(e?.message || e) }, { status: 502, headers: noStoreHeaders });
    }
  }

  const raw = req.nextUrl.searchParams.get("raw");
  if (raw) {
    if (!allowed(raw)) return NextResponse.json({ error: "Host not allowed or invalid url", allowed: Array.from(ALLOWED_HOSTS) }, { status: 400, headers: noStoreHeaders });
    const max = Math.min(Number(req.nextUrl.searchParams.get("max")) || 6000, 20000);
    try {
      const res = await fetch(raw, { headers: BROWSER_HEADERS, cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000) });
      const body = await res.text();
      return NextResponse.json({ url: raw, status: res.status, contentType: res.headers.get("content-type"), bytes: body.length, body: body.slice(0, max) }, { headers: noStoreHeaders });
    } catch (e: any) {
      return NextResponse.json({ url: raw, error: String(e?.message || e) }, { status: 502, headers: noStoreHeaders });
    }
  }

  const gql = req.nextUrl.searchParams.get("gql");
  if (gql) {
    if (!allowed(gql)) return NextResponse.json({ error: "Host not allowed or invalid url", allowed: Array.from(ALLOWED_HOSTS) }, { status: 400, headers: noStoreHeaders });
    const query =
      req.nextUrl.searchParams.get("query") ||
      "{ __schema { queryType { name fields { name args { name type { name kind ofType { name kind } } } type { name kind ofType { name kind } } } } } }";
    try {
      const res = await fetch(gql, {
        method: "POST",
        headers: { ...BROWSER_HEADERS, "Content-Type": "application/json", Accept: "application/json", Origin: "https://www.golfchannel.com", Referer: "https://www.golfchannel.com/" },
        body: JSON.stringify({ query }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.text();
      return NextResponse.json({ url: gql, status: res.status, contentType: res.headers.get("content-type"), bytes: body.length, body: body.slice(0, 12000) }, { headers: noStoreHeaders });
    } catch (e: any) {
      return NextResponse.json({ url: gql, error: String(e?.message || e) }, { status: 502, headers: noStoreHeaders });
    }
  }

  const scan = req.nextUrl.searchParams.get("scan");
  if (scan) {
    let parsed: URL;
    try {
      parsed = new URL(scan);
    } catch {
      return NextResponse.json({ error: "Invalid scan url" }, { status: 400, headers: noStoreHeaders });
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
      return NextResponse.json({ error: `Host not allowed: ${parsed.hostname}`, allowed: Array.from(ALLOWED_HOSTS) }, { status: 400, headers: noStoreHeaders });
    }
    try {
      const res = await fetch(scan, { headers: BROWSER_HEADERS, cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15000) });
      const html = await res.text();
      const attr = (re: RegExp) => Array.from(new Set(Array.from(html.matchAll(re)).map((m) => m[1]))).slice(0, 60);
      const interesting = Array.from(
        new Set(
          (html.match(/(?:https?:)?\/\/[^\s"'<>\\)]+|\/[A-Za-z0-9_\-\/\.]*(?:api|json|feed|leaderboard|scoring|live)[A-Za-z0-9_\-\/\.\?=&]*/gi) || []).filter((u) =>
            /leaderboard|scor|live|api|json|feed|sportradar|srarena|golfstat|tournament|event/i.test(u),
          ),
        ),
      ).slice(0, 120);
      return NextResponse.json(
        { url: scan, status: res.status, bytes: html.length, scripts: attr(/<script[^>]+src=["']([^"']+)["']/gi), iframes: attr(/<iframe[^>]+src=["']([^"']+)["']/gi), interestingUrls: interesting },
        { headers: noStoreHeaders },
      );
    } catch (e: any) {
      return NextResponse.json({ url: scan, error: String(e?.message || e) }, { status: 502, headers: noStoreHeaders });
    }
  }

  if (req.nextUrl.searchParams.get("dump")) {
    return NextResponse.json(await dump(eventQuery || "australian", req.nextUrl.searchParams.get("player")), { headers: noStoreHeaders });
  }

  let urls = CANDIDATES;
  if (extra) {
    let parsed: URL;
    try {
      parsed = new URL(extra);
    } catch {
      return NextResponse.json({ error: "Invalid url" }, { status: 400, headers: noStoreHeaders });
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
      return NextResponse.json(
        { error: `Host not allowed: ${parsed.hostname}`, allowed: Array.from(ALLOWED_HOSTS) },
        { status: 400, headers: noStoreHeaders },
      );
    }
    urls = [extra];
  }

  const results = await Promise.all(urls.map((u) => probe(u, eventQuery)));
  return NextResponse.json({ checkedAt: new Date().toISOString(), eventQuery, results }, { headers: noStoreHeaders });
}

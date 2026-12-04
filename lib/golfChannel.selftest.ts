// Run: npx tsx lib/golfChannel.selftest.ts
// Uses a fake GraphQL fetcher fed with REAL values captured from
// golfchannel.com on 2026-12-03 (Capital.com Australian Open, Kingston Heath).
import assert from "node:assert/strict";
import {
  fetchGolfChannelModel, loadGcHoleScores, parseGcToPar, GcFetcher, GcNameStore, GcName,
} from "./golfChannel";
import {
  findDgEuroPlayerMatch, getDgEuroCurrentRoundStat, computeDgEuroHoleScore, findDgEuroLeader, dgEuroRoundResult,
} from "./dgEuroLiveModel";

const EVENT = "000001a2-0e7d-dd63-a9ff-affda0260000";
const COURSE = "kingston-heath";
const holes = (strokes: (number | null)[]) => Object.fromEntries(strokes.map((s, i) => [`hole${i + 1}`, { strokes: s }]));
const parHoles = (pars: number[]) => Object.fromEntries(pars.map((p, i) => [`hole${i + 1}`, { par: p, yardage: 400 }]));

const R1_PAR = [4, 3, 4, 4, 4, 4, 4, 5, 4, 5, 3, 4, 4, 4, 4, 4, 3, 4];
const R2_PAR = R1_PAR; // same course, fine for this test

const rs = (score: string, thru: string | null, total: number | null) => ({ roundScore: score, thru, roundTotal: total, completed: thru === "F" });
const tt = (iso: string, local: string) => ({ courseId: COURSE, teeTimeIso: iso, teeTimeLocal: local });

// Niemann: R1 66 (-5), R2 68 (-3) -> -8 total. Steelman: mid R2 (thru 17). Ghost: not started R2.
const leaderboard = {
  currentRound: 2,
  rows: [
    { __typename: "CutlineModule" },
    { golferId: "N1", position: "1", overallPar: "-8", overallParInt: -8, status: "active",
      round1PlayerRoundScore: rs("-5", "F", 66), round2PlayerRoundScore: rs("-3", "F", 68),
      round1PlayerRoundTeeTime: tt("2026-12-02T20:20:00Z", "7:20 AM"), round2PlayerRoundTeeTime: tt("2026-12-03T01:10:00Z", "12:10 PM") },
    { golferId: "S1", position: "T2", overallPar: "-4", overallParInt: -4, status: "active",
      round1PlayerRoundScore: rs("-2", "F", 69), round2PlayerRoundScore: rs("-2", "17", null),
      round2PlayerRoundTeeTime: tt("2026-12-02T23:50:00Z", "10:50 AM") },
    { golferId: "G1", position: "T50", overallPar: "E", overallParInt: 0, status: "active",
      round1PlayerRoundScore: rs("E", "F", 71), round2PlayerRoundScore: rs("-", null, null),
      round2PlayerRoundTeeTime: tt("2026-12-03T03:05:00Z", "2:05 PM") },
  ],
};
const niemannR1 = [3, 2, 4, 3, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 4, 4, 3, 4]; // 66 on par 71
const niemannR2 = [4, 3, 4, 4, 5, 4, 4, 4, 3, 4, 3, 4, 4, 4, 4, 4, 3, 3]; // 68
const steelmanR2 = [4, 3, 4, 4, 4, 4, 4, 5, null, 5, 3, 4, 4, 4, 4, 4, 3, 4];
// (pars above are the test's own sheet; expectations below are computed from them)
const par = (arr: number[], to?: number) => arr.slice(0, to).reduce((a, b) => a + b, 0);

const names: Record<string, GcName> = { N1: { first: "Joel", last: "Niemann" }, S1: { first: "Wade", last: "Steelman" }, G1: { first: "Ghost", last: "Player" } };
let playerCalls = 0;
const fake: GcFetcher = async (op, _q, vars: any) => {
  const id = String(vars.id);
  if (op === "LastUpdated") return { LastUpdated: { id, timestamp: 1000 } };
  if (vars.timestamp !== 1000) throw new Error("timestamp required"); // mirrors the real service
  if (op === "Leaderboard") return { Leaderboard: leaderboard };
  if (op === "EventTees") return { EventTees: { round1Tees: { courseId: COURSE, ...parHoles(R1_PAR) }, round2Tees: { courseId: COURSE, ...parHoles(R2_PAR) } } };
  if (op === "Player") { playerCalls++; const n = names[id]; return { Player: { id, firstName: n.first, lastName: n.last } }; }
  if (op === "Scorecard") {
    const m = id.match(/player-(\w+)-round-(\d)-scorecard/)!;
    const table: Record<string, (number | null)[]> = { "N1:1": niemannR1, "N1:2": niemannR2, "S1:2": steelmanR2, "G1:2": Array(18).fill(null) };
    const s = table[`${m[1]}:${m[2]}`];
    if (!s) throw new Error("no such scorecard");
    return { Scorecard: holes(s) };
  }
  throw new Error("unexpected op " + op);
};

let saved: Record<string, GcName> = {};
const store: GcNameStore = { load: async () => saved, save: async (n) => { saved = n; } };

(async () => {
  assert.equal(parseGcToPar("-3"), -3); assert.equal(parseGcToPar("E"), 0); assert.equal(parseGcToPar("+2"), 2); assert.equal(parseGcToPar("-"), null); assert.equal(parseGcToPar(null), null);

  const model = await fetchGolfChannelModel(EVENT, store, fake);
  assert.equal(model.players.length, 3, "cutline row skipped, 3 golfers");
  assert.equal(playerCalls, 3);
  await fetchGolfChannelModel(EVENT, store, fake);
  assert.equal(playerCalls, 3, "names cached - no refetch");
  assert.equal(model.currentRound, 2);

  const niemann = findDgEuroPlayerMatch("Joel Niemann", model.players)!;
  assert.equal(niemann.currentScore, -8);
  assert.equal(niemann.currentPos, "1");
  assert.equal(niemann.teeTimesIso!["2"], "2026-12-03T01:10:00Z");
  const steelman = findDgEuroPlayerMatch("Wade Steelman", model.players)!;
  assert.equal(steelman.thru, 17);

  // Before any scorecard is fetched, round score/thru still work from the leaderboard summary.
  let st = getDgEuroCurrentRoundStat(model, steelman, 2);
  assert.equal(st.scoreToPar, -2); assert.equal(st.thru, 17); assert.equal(st.birdies, null, "birdie counts wait for holes");
  st = getDgEuroCurrentRoundStat(model, niemann, 1);
  assert.equal(st.scoreToPar, -5, "a finished past round works from the summary");

  await loadGcHoleScores(model, [{ playerNum: "N1", round: 1 }, { playerNum: "N1", round: 2 }, { playerNum: "S1", round: 2 }, { playerNum: "G1", round: 2 }], fake);
  assert.ok(!model.playerScores["G1"], "not-started player records nothing");

  // Hole math ties out to the leaderboard totals.
  st = getDgEuroCurrentRoundStat(model, niemann, 1);
  assert.equal(st.fromHoleData, true);
  assert.equal(st.scoreToPar, niemannR1.reduce((a, b) => a + b, 0) - par(R1_PAR));
  assert.equal(st.thru, 18);
  const r2 = getDgEuroCurrentRoundStat(model, niemann, 2);
  assert.equal(r2.scoreToPar, niemannR2.reduce((a, b) => a + b, 0) - par(R2_PAR));
  const sm = getDgEuroCurrentRoundStat(model, steelman, 2);
  assert.equal(sm.thru, 17, "hole 9 unplayed, 17 holes recorded");
  assert.equal(sm.scoreToPar, steelmanR2.reduce<number>((a, b) => a + (b ?? 0), 0) - (par(R2_PAR) - R2_PAR[8]));
  assert.deepEqual(computeDgEuroHoleScore(model, "S1", 2, 9), { thru: 0, diff: null }, "unplayed hole");
  assert.equal(computeDgEuroHoleScore(model, "N1", 1, 1).diff, -1, "Niemann 3 on a par 4");

  // Partial hole data must NOT corrupt cumulative totals (only some rounds loaded).
  const leader = findDgEuroLeader(model)!;
  assert.equal(leader.player.displayName, "Joel Niemann");
  assert.equal(leader.totalToPar, -8);

  // Whole-field summary helper.
  assert.deepEqual(dgEuroRoundResult(model, "G1", 1), { scoreToPar: 0, thru: 18 });
  assert.equal(dgEuroRoundResult(model, "G1", 2), null, "not started");

  console.log("golfChannel selftest: all assertions passed");
})().catch((e) => { console.error(e); process.exit(1); });

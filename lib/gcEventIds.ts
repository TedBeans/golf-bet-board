// Golf Channel event UUIDs for every DP World Tour event on the 2027 schedule
// (season runs Nov 2026 - Nov 2027), keyed by the tournament name used in the
// mapping. Collected 2026-12-03 by scanning each event's golfchannel.com page
// for the id in its <bsp-leaderboard ... data-event-id="..."> tag (NOT the ids
// that appear inside <style> CSS selectors - those belong to older events).
//
// To use one: set `gcEventId` on that tournament in the mapping (Admin ->
// Bulk-restore mapping), e.g.
//   {"Qatar Masters": {"dataSource": "dpwt", "gcEventId": "000001a2-0e7d-dd63-a9ff-affda7230000"}}
//
// Future events return an empty leaderboard until play starts - that is
// expected, the id is still the right one. Entries with id null had no page at
// the guessed address yet; `tryNext` lists the page names Golf Channel may use.
export type GcEventEntry = { id: string | null; slug: string; start?: string; end?: string; tryNext?: string[] }; // start/end: "YYYY-MM-DD", used to tell events apart when matching a name loosely

export const GC_EVENT_IDS: Record<string, GcEventEntry> = {
  "BMW Australian PGA Championship": { id: "000001a2-0e7d-dd63-a9ff-affd99ac0000", start: "2026-11-26", end: "2026-11-29", slug: "bmw-australian-pga-championship" },
  "Capital.com Australian Open": { id: "000001a2-0e7d-dd63-a9ff-affda0260000", start: "2026-12-03", end: "2026-12-06", slug: "capital-com-australian-open" },
  "Nedbank Golf Challenge in honour of Gary Player": { id: "000001a2-0e7d-dd63-a9ff-affda1890000", start: "2026-12-03", end: "2026-12-06", slug: "nedbank-golf-challenge-in-honour-of-gary-player" },
  "AfrAsia Bank Mauritius Open": { id: "000001a2-0e7d-dd63-a9ff-affda2a10000", start: "2026-12-10", end: "2026-12-13", slug: "afrasia-bank-mauritius-open" },
  "Hero Dubai Desert Classic": { id: "000001a2-0e7d-dd63-a9ff-affda4fb0000", start: "2027-01-21", end: "2027-01-24", slug: "hero-dubai-desert-classic" },
  "Bapco Energies Bahrain Championship": { id: "000001a2-0e7d-dd63-a9ff-affda6060000", start: "2027-01-28", end: "2027-01-31", slug: "bapco-energies-bahrain-championship" },
  "Qatar Masters": { id: "000001a2-0e7d-dd63-a9ff-affda7230000", start: "2027-02-03", end: "2027-02-06", slug: "qatar-masters" },
  "Magical Kenya Open": { id: "000001a2-0e7d-dd63-a9ff-affda8210000", start: "2027-02-18", end: "2027-02-21", slug: "magical-kenya-open" },
  "Alfred Dunhill Championship": { id: "000001a2-0e7d-dd63-a9ff-affda92c0000", start: "2027-02-25", end: "2027-02-28", slug: "alfred-dunhill-championship" },
  "Investec South African Open Championship": { id: "000001a2-0e7d-dd63-a9ff-affdca150000", start: "2027-03-04", end: "2027-03-07", slug: "investec-south-african-open-championship" },
  "Joburg Open": { id: "000001a2-0e7d-dd63-a9ff-affdcb710000", start: "2027-03-11", end: "2027-03-14", slug: "joburg-open" },
  "Deutsche Bank Singapore Open": { id: "000001a2-0e7d-dd63-a9ff-affdcfe00000", start: "2027-04-15", end: "2027-04-18", slug: "deutsche-bank-singapore-open" },
  "Volvo China Open": { id: "000001a2-0e7d-dd63-a9ff-affdd0f00000", start: "2027-04-22", end: "2027-04-25", slug: "volvo-china-open" },
  "Turkish Airlines Open": { id: "000001a2-0e7d-dd63-a9ff-affdd2090000", start: "2027-04-29", end: "2027-05-02", slug: "turkish-airlines-open" },
  "Estrella Damm Catalunya Championship": { id: "000001a2-0e7d-dd63-a9ff-affdd3170000", start: "2027-05-06", end: "2027-05-09", slug: "estrella-damm-catalunya-championship" },
  "Open de Portugal": { id: null, start: "2027-05-13", end: "2027-05-16", slug: "open-de-portugal", tryNext: ["portugal-open (404)", "open-de-portugal-2027", "portugal-masters"] },
  "BMW International Open": { id: "000001a2-0e7d-dd63-a9ff-affdef480000", start: "2027-05-27", end: "2027-05-30", slug: "bmw-international-open" },
  "Soudal Open": { id: "000001a2-0e7d-dd63-a9ff-affdf0590000", start: "2027-06-03", end: "2027-06-06", slug: "soudal-open" },
  "KLM Open": { id: "000001a2-0e7d-dd63-a9ff-affdf15b0000", start: "2027-06-10", end: "2027-06-13", slug: "klm-open" },
  // Golf Channel's page title is "DS Automobiles 84° Open d'Italia" (slug has no hyphen in d'Italia).
  "DS Automobiles 84 Open d'Italia": { id: "000001a2-0e7d-dd63-a9ff-affdf3a10000", start: "2027-06-24", end: "2027-06-27", slug: "ds-automobiles-84-open-ditalia" },
  "Amgen Irish Open": { id: "000001a2-0e7d-dd63-a9ff-affdf4230000", start: "2027-07-01", end: "2027-07-04", slug: "amgen-irish-open" },
  "Husqvarna British Masters hosted by Sir Nick Faldo": { id: "000001a2-0e7e-dd63-a9ff-afff10e60000", start: "2027-08-19", end: "2027-08-22", slug: "husqvarna-british-masters-hosted-by-sir-nick-faldo" },
  "Omega European Masters": { id: "000001a2-0e7e-dd63-a9ff-afff11e00000", start: "2027-09-02", end: "2027-09-05", slug: "omega-european-masters" },
  "FedEx Open de France": { id: "000001a2-0e7e-dd63-a9ff-afff12f00000", start: "2027-09-09", end: "2027-09-12", slug: "fedex-open-de-france" },
  "BMW PGA Championship": { id: "000001a2-0e7e-dd63-a9ff-afff150f0000", start: "2027-09-23", end: "2027-09-26", slug: "bmw-pga-championship" },
  "Alfred Dunhill Links Championship": { id: "000001a2-0e7e-dd63-a9ff-afff15ac0000", start: "2027-09-30", end: "2027-10-03", slug: "alfred-dunhill-links-championship" },
  "Open de Espana presented by Madrid": { id: "000001a2-0e7e-dd63-a9ff-afff16580000", start: "2027-10-07", end: "2027-10-10", slug: "open-de-espana-presented-by-madrid" },
  // Golf Channel calls last year's event "DP World India Championship" (no "Tour").
  "DP World Tour India Championship": { id: "000001a2-0e7e-dd63-a9ff-afff17560000", start: "2027-10-14", end: "2027-10-17", slug: "dp-world-india-championship" },
  "Hong Kong Open": { id: "000001a2-0e7e-dd63-a9ff-afff17d00000", start: "2027-10-21", end: "2027-10-24", slug: "hong-kong-open" },
  "Abu Dhabi Championship": { id: "000001a2-0e7e-dd63-a9ff-afff2b3a0000", start: "2027-11-04", end: "2027-11-07", slug: "abu-dhabi-championship" },
  "DP World Tour Championship": { id: "000001a2-0e7e-dd63-a9ff-afff2c380000", start: "2027-11-11", end: "2027-11-14", slug: "dp-world-tour-championship-dubai" },
};

// Looser matching on what makes an event recognisable: sponsor/place words
// left after dropping generic words and "presented by ..." style tails.
const GENERIC = new Set(["the", "of", "in", "de", "la", "at", "and", "presented", "by", "hosted", "honour", "honor", "dp", "world", "tour", "golf", "championship", "challenge", "classic", "open", "masters", "international"]);

function nameTokens(name: string): Set<string> {
  const base = name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(presented by|hosted by|in honou?r of)\b.*$/, "")
    .replace(/[^a-z0-9 ]+/g, " ");
  const all = base.split(/\s+/).filter(Boolean);
  const distinct = all.filter((t) => !GENERIC.has(t));
  return new Set(distinct.length > 0 ? distinct : all);
}

function nameScore(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  if (inter === 0) return 0;
  const jaccard = inter / (a.size + b.size - inter);
  const subset = inter === a.size || inter === b.size; // one name is a shortened form of the other
  return subset ? Math.max(jaccard, 0.8) : jaccard;
}

const DAY = 86400000;
function windowsOverlap(aStart: string, aEnd: string | undefined, bStart: string, bEnd: string | undefined, slackDays = 3): boolean {
  const a0 = Date.parse(aStart), a1 = Date.parse(aEnd || aStart);
  const b0 = Date.parse(bStart), b1 = Date.parse(bEnd || bStart);
  if ([a0, a1, b0, b1].some(isNaN)) return true; // unparseable dates can't rule anything out
  return a0 - slackDays * DAY <= b1 && b0 - slackDays * DAY <= a1;
}

// Golf Channel event id for a tournament name as it appears in the mapping.
// Exact name first. Otherwise the closest name that is similar enough AND, when
// both sides have dates, falls in the same dates - so "Nedbank Championship"
// finds "Nedbank Golf Challenge in honour of Gary Player", while "BMW PGA
// Championship" and "BMW Australian PGA Championship" (months apart) never get
// mixed up. Ambiguous or weak matches return null (DataGolf is used instead).
export function gcEventIdFor(tournamentName: string, dates?: { startDate?: string; endDate?: string }): string | null {
  const exact = GC_EVENT_IDS[tournamentName];
  if (exact) return exact.id ?? null;
  const want = nameTokens(tournamentName);
  if (want.size === 0) return null;
  const scored: { entry: GcEventEntry; score: number }[] = [];
  for (const [name, entry] of Object.entries(GC_EVENT_IDS)) {
    if (!entry.id) continue;
    const score = nameScore(want, nameTokens(name));
    if (score < 0.6) continue;
    if (dates?.startDate && entry.start && !windowsOverlap(dates.startDate, dates.endDate, entry.start, entry.end)) continue;
    scored.push({ entry, score });
  }
  if (scored.length === 0) return null;
  scored.sort((x, y) => y.score - x.score);
  if (scored.length > 1 && scored[0].score - scored[1].score < 0.1 && scored[0].entry.id !== scored[1].entry.id) return null; // ambiguous
  return scored[0].entry.id;
}

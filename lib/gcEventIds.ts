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
export type GcEventEntry = { id: string | null; slug: string; tryNext?: string[] };

export const GC_EVENT_IDS: Record<string, GcEventEntry> = {
  "BMW Australian PGA Championship": { id: "000001a2-0e7d-dd63-a9ff-affd99ac0000", slug: "bmw-australian-pga-championship" },
  "Capital.com Australian Open": { id: "000001a2-0e7d-dd63-a9ff-affda0260000", slug: "capital-com-australian-open" },
  "Nedbank Golf Challenge in honour of Gary Player": { id: "000001a2-0e7d-dd63-a9ff-affda1890000", slug: "nedbank-golf-challenge-in-honour-of-gary-player" },
  // Same event under the name our plays come in with.
  "Nedbank Championship": { id: "000001a2-0e7d-dd63-a9ff-affda1890000", slug: "nedbank-golf-challenge-in-honour-of-gary-player" },
  "AfrAsia Bank Mauritius Open": { id: "000001a2-0e7d-dd63-a9ff-affda2a10000", slug: "afrasia-bank-mauritius-open" },
  "Hero Dubai Desert Classic": { id: "000001a2-0e7d-dd63-a9ff-affda4fb0000", slug: "hero-dubai-desert-classic" },
  "Bapco Energies Bahrain Championship": { id: "000001a2-0e7d-dd63-a9ff-affda6060000", slug: "bapco-energies-bahrain-championship" },
  "Qatar Masters": { id: "000001a2-0e7d-dd63-a9ff-affda7230000", slug: "qatar-masters" },
  "Magical Kenya Open": { id: "000001a2-0e7d-dd63-a9ff-affda8210000", slug: "magical-kenya-open" },
  "Alfred Dunhill Championship": { id: "000001a2-0e7d-dd63-a9ff-affda92c0000", slug: "alfred-dunhill-championship" },
  "Investec South African Open Championship": { id: "000001a2-0e7d-dd63-a9ff-affdca150000", slug: "investec-south-african-open-championship" },
  "Joburg Open": { id: "000001a2-0e7d-dd63-a9ff-affdcb710000", slug: "joburg-open" },
  "Deutsche Bank Singapore Open": { id: "000001a2-0e7d-dd63-a9ff-affdcfe00000", slug: "deutsche-bank-singapore-open" },
  "Volvo China Open": { id: "000001a2-0e7d-dd63-a9ff-affdd0f00000", slug: "volvo-china-open" },
  "Turkish Airlines Open": { id: "000001a2-0e7d-dd63-a9ff-affdd2090000", slug: "turkish-airlines-open" },
  "Estrella Damm Catalunya Championship": { id: "000001a2-0e7d-dd63-a9ff-affdd3170000", slug: "estrella-damm-catalunya-championship" },
  "Open de Portugal": { id: null, slug: "open-de-portugal", tryNext: ["portugal-open (404)", "open-de-portugal-2027", "portugal-masters"] },
  "BMW International Open": { id: "000001a2-0e7d-dd63-a9ff-affdef480000", slug: "bmw-international-open" },
  "Soudal Open": { id: "000001a2-0e7d-dd63-a9ff-affdf0590000", slug: "soudal-open" },
  "KLM Open": { id: "000001a2-0e7d-dd63-a9ff-affdf15b0000", slug: "klm-open" },
  // Golf Channel's page title is "DS Automobiles 84° Open d'Italia" (slug has no hyphen in d'Italia).
  "DS Automobiles 84 Open d'Italia": { id: "000001a2-0e7d-dd63-a9ff-affdf3a10000", slug: "ds-automobiles-84-open-ditalia" },
  "Amgen Irish Open": { id: "000001a2-0e7d-dd63-a9ff-affdf4230000", slug: "amgen-irish-open" },
  "Husqvarna British Masters hosted by Sir Nick Faldo": { id: "000001a2-0e7e-dd63-a9ff-afff10e60000", slug: "husqvarna-british-masters-hosted-by-sir-nick-faldo" },
  "Omega European Masters": { id: "000001a2-0e7e-dd63-a9ff-afff11e00000", slug: "omega-european-masters" },
  "FedEx Open de France": { id: "000001a2-0e7e-dd63-a9ff-afff12f00000", slug: "fedex-open-de-france" },
  "BMW PGA Championship": { id: "000001a2-0e7e-dd63-a9ff-afff150f0000", slug: "bmw-pga-championship" },
  "Alfred Dunhill Links Championship": { id: "000001a2-0e7e-dd63-a9ff-afff15ac0000", slug: "alfred-dunhill-links-championship" },
  "Open de Espana presented by Madrid": { id: "000001a2-0e7e-dd63-a9ff-afff16580000", slug: "open-de-espana-presented-by-madrid" },
  // Golf Channel calls last year's event "DP World India Championship" (no "Tour").
  "DP World Tour India Championship": { id: "000001a2-0e7e-dd63-a9ff-afff17560000", slug: "dp-world-india-championship" },
  "Hong Kong Open": { id: "000001a2-0e7e-dd63-a9ff-afff17d00000", slug: "hong-kong-open" },
  "Abu Dhabi Championship": { id: "000001a2-0e7e-dd63-a9ff-afff2b3a0000", slug: "abu-dhabi-championship" },
  "DP World Tour Championship": { id: "000001a2-0e7e-dd63-a9ff-afff2c380000", slug: "dp-world-tour-championship-dubai" },
};

export function gcEventIdFor(tournamentName: string): string | null {
  return GC_EVENT_IDS[tournamentName]?.id ?? null;
}

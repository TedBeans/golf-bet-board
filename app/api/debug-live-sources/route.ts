import { NextRequest, NextResponse } from "next/server";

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

export async function GET(req: NextRequest) {
  const noStoreHeaders = { "Cache-Control": "no-store, no-cache, must-revalidate" };
  const eventQuery = req.nextUrl.searchParams.get("event");
  const extra = req.nextUrl.searchParams.get("url");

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

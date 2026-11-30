import { Mapping } from "./mapping";

type TournMeta = Mapping["tournaments"][string] | undefined;

// How many days ahead of its first round a tournament starts showing in the
// "upcoming this week" widget. 6 means: today + the next 6 days (a full
// 7-day window), so on Monday it catches that Thursday's start.
export const UPCOMING_WINDOW_DAYS = 6;

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

// Whether a tournament shows in the live board's "upcoming this week" widget.
// `todayCentral` is a Central-time "YYYY-MM-DD" (see nowInCentral()).
//
// tm.upcoming is a three-way manual override on top of the dates:
//   undefined -> automatic: on from 6 days before startDate through endDate
//   true      -> forced on, but only until the tournament's endDate passes,
//                so a stale checkbox from an old week can't linger forever
//   false     -> forced off
// With no startDate/endDate to go on, the manual flag is all there is.
export function isShownUpcoming(tm: TournMeta, todayCentral: string): boolean {
  if (!tm) return false;
  if (tm.upcoming === false) return false;
  const { startDate, endDate } = tm;
  if (endDate && endDate < todayCentral) return false; // already over
  if (tm.upcoming === true) return true;
  if (!startDate) return false;
  return startDate <= addDays(todayCentral, UPCOMING_WINDOW_DAYS);
}

// Sort key + grouping for the Admin tournament list.
export type TournGroup = { label: string; names: string[] };

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function monthLabel(startDate: string): string {
  const [y, m] = startDate.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

// Current + future tournaments first (soonest first), then past ones (most
// recent first), then anything with no start date. Each section is split
// into month headers by start date.
export function groupTournamentsByMonth(
  names: string[],
  tournaments: Mapping["tournaments"],
  todayCentral: string,
): { upcoming: TournGroup[]; past: TournGroup[]; undated: string[] } {
  const dated = names.filter((n) => tournaments[n]?.startDate);
  const undated = names.filter((n) => !tournaments[n]?.startDate).sort((a, b) => a.localeCompare(b));
  const isPast = (n: string) => {
    const t = tournaments[n];
    return (t.endDate || t.startDate!) < todayCentral;
  };
  const byStart = (a: string, b: string) =>
    tournaments[a].startDate!.localeCompare(tournaments[b].startDate!) || a.localeCompare(b);

  function group(list: string[]): TournGroup[] {
    const out: TournGroup[] = [];
    for (const n of list) {
      const label = monthLabel(tournaments[n].startDate!);
      const last = out[out.length - 1];
      if (last && last.label === label) last.names.push(n);
      else out.push({ label, names: [n] });
    }
    return out;
  }

  return {
    upcoming: group(dated.filter((n) => !isPast(n)).sort(byStart)),
    past: group(dated.filter(isPast).sort((a, b) => byStart(b, a))),
    undated,
  };
}

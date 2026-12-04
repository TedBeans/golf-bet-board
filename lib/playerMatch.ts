import { normalizeName } from "./nameNorm";

// Strict-but-forgiving player name matcher: finds the ONE player in a field
// that a bet's free-text name refers to, or null. Built to replace the tiered
// "first thing that vaguely fits wins" matchers, which attached the wrong
// player's stats in real cases:
//   - "Nacho Elvira" -> Manuel Elvira (same surname, first name never checked)
//   - "Si Woo Kim", "Tom Kim", "Michael Kim" -> Nathan Kimsey ("kim" is a
//     prefix of "kimsey", and nobody checked the player was even the same
//     person - he simply wasn't in the field)
//
// Rules, in order:
//   1. Exact full-name match (after stripping accents/dots/case) wins outright.
//   2. Otherwise a candidate must match on BOTH surname and first name:
//        surname    - the bet's surname words are all within the player's
//                     surname words, or vice versa ("Niklas Norgaard" ~
//                     "Niklas Norgaard Moller"; "Jordan L Smith" ~ "Jordan
//                     Smith"). Never a bare string-prefix ("kim" != "kimsey").
//        first name - equal, an initial of the other, a nickname pair
//                     (Nacho/Ignacio), or one is a 3+ letter prefix of the
//                     other (Matt/Matthew). Extra given names are ignored
//                     ("Jayden Schaper" ~ "Jayden Trey Schaper").
//   3. If exactly one candidate passes, it is the match. If several do, the
//      one whose full given names also agree wins; still tied -> null.
//      Never guess between two players.
//   4. A one-word bet name ("Scheffler") matches only a unique surname.
//   5. Reversed East-Asian order ("Kim Si Woo" vs "Si Woo Kim") matches when
//      both sides have exactly the same set of words.
// null is always safer than a wrong player: the bet just shows no auto stats.

type Candidate = { displayName: string; lastName: string };

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

// Pairs where neither name is a prefix of the other.
const NICKNAMES: Record<string, string[]> = {
  nacho: ["ignacio"], mike: ["michael"], dave: ["david"], bob: ["robert"], bobby: ["robert"],
  bill: ["william"], billy: ["william"], jim: ["james"], jimmy: ["james"], rick: ["richard"],
  rich: ["richard"], dick: ["richard"], tony: ["anthony", "antonio"], pepe: ["jose"],
  kike: ["enrique"], manu: ["manuel"], paco: ["francisco"], toni: ["antonio"], tom: ["thomas"],
  tommy: ["thomas"], jon: ["jonathan", "john"], johnny: ["john", "jonathan"], jack: ["john"],
  chuck: ["charles"], charlie: ["charles"], ted: ["edward", "theodore"], ed: ["edward", "edwin"],
  eddie: ["edward", "edwin"], hank: ["henry"], harry: ["harold", "henry"], jake: ["jacob"],
  jacob: ["jake"], will: ["william"], zach: ["zachary"], zack: ["zachary"], matt: ["matthew"],
  nick: ["nicholas", "nicolas"], alex: ["alexander", "alejandro", "alexandre"], sandy: ["alexander"],
  pat: ["patrick", "patton"], steve: ["steven", "stephen"], stevie: ["steven", "stephen"],
  joe: ["joseph", "joaquin"], josh: ["joshua"], sam: ["samuel"], dan: ["daniel"], danny: ["daniel"],
  ben: ["benjamin"], andy: ["andrew"], drew: ["andrew"], chris: ["christopher", "christian"],
  fred: ["frederick", "frederic"], freddy: ["frederick", "frederic"], greg: ["gregory", "gregorio"],
  ricky: ["richard", "ricardo"], rafa: ["rafael"], nico: ["nicolas", "nicolai"], seb: ["sebastian"],
};

function tokens(s: string): string[] {
  return normalizeName(s)
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter((t) => t && !SUFFIXES.has(t));
}

function firstNamesCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length === 1 || b.length === 1) return a[0] === b[0]; // initial
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  return !!(NICKNAMES[a]?.includes(b) || NICKNAMES[b]?.includes(a) ||
    NICKNAMES[a]?.some((full) => full.startsWith(b) || b.startsWith(full)) ||
    NICKNAMES[b]?.some((full) => full.startsWith(a) || a.startsWith(full)));
}

function isSubset(small: string[], big: string[]): boolean {
  return small.length > 0 && small.every((t) => big.includes(t));
}

export function matchPlayerName<T extends Candidate>(betName: string, players: T[]): T | null {
  const bet = tokens(betName);
  if (bet.length === 0) return null;
  const betFull = bet.join(" ");

  // 1. exact
  const exact = players.filter((p) => tokens(p.displayName).join(" ") === betFull);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null; // two identical names in one field - cannot tell

  // 4. one-word bet: unique surname only
  if (bet.length === 1) {
    const hits = players.filter((p) => tokens(p.lastName).includes(bet[0]));
    return hits.length === 1 ? hits[0] : null;
  }

  // 5. same words, different order
  const betSet = [...bet].sort().join(" ");
  const reordered = players.filter((p) => [...tokens(p.displayName)].sort().join(" ") === betSet);
  if (reordered.length === 1) return reordered[0];

  // 2. surname AND first name must both fit
  const betFirst = bet[0];
  const compatible: { p: T; givenAgree: boolean }[] = [];
  for (const p of players) {
    const pTokens = tokens(p.displayName);
    const pLast = tokens(p.lastName);
    if (pTokens.length === 0 || pLast.length === 0) continue;
    const pGiven = pTokens.filter((t) => !pLast.includes(t));
    const pFirst = pGiven[0] ?? pTokens[0];
    // The bet's surname words = everything after the first word.
    const betRest = bet.slice(1);
    const betLastWordsFit =
      isSubset(pLast, betRest) || isSubset(betRest, pLast) || pLast.includes(bet[bet.length - 1]) && isSubset([bet[bet.length - 1]], pLast);
    // "Jordan L Smith": middle initial in the bet must not break the surname test.
    const betRestNoInitials = betRest.filter((t) => t.length > 1);
    const surnameFits = betLastWordsFit || isSubset(pLast, betRestNoInitials) || isSubset(betRestNoInitials, pLast);
    if (!surnameFits) continue;
    if (!firstNamesCompatible(betFirst, pFirst)) continue;
    compatible.push({ p, givenAgree: pGiven.length > 0 && pGiven.includes(betFirst) });
  }
  if (compatible.length === 1) return compatible[0].p;
  if (compatible.length > 1) {
    const strong = compatible.filter((c) => c.givenAgree);
    return strong.length === 1 ? strong[0].p : null;
  }
  return null;
}

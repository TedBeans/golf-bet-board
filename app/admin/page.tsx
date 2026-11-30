"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { Bet } from "../../lib/seed";
import { Mapping, EMPTY_MAPPING, resolveRoundPar } from "../../lib/mapping";
import { parseCombinedText, ParseResult } from "../../lib/parseCombined";
import { parsePersonalText, ParsePersonalResult } from "../../lib/parsePersonal";
import { sortByPersonalOrder } from "../../lib/personalOrder";
import { defaultUnitsToWinOne } from "../../lib/units";
import { nowInCentral } from "../../lib/centralTime";
import { isShownUpcoming, groupTournamentsByMonth } from "../../lib/upcoming";
import { Parlay, ParlayLegRef } from "../../lib/parlay";
import { Settings, DEFAULT_SETTINGS } from "../../lib/settings";
import GolfFlagIcon from "../GolfFlagIcon";
import HoleScorecardModal from "../HoleScorecardModal";
import { useScorecardPopover } from "../useScorecardPopover";
import { COURSE_FACTS } from "../CourseFactsPanel";
import { fetchFresh } from "../../lib/fetchFresh";
import { parseDpwtRosterCapture, parseDpwtTeeTimesText } from "../../lib/dpwt";
import { normalizeName } from "../../lib/nameNorm";

function ArchivedRoundBets({ bets }: { bets: Bet[] }) {
  const { openKey, state, open, openTournament, openRound } = useScorecardPopover();
  return (
    <div style={{ marginTop: 8 }}>
      {bets.map((b) => (
        <div key={b.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
          <span style={{ position: "relative", display: "inline-block" }}>
            <span
              style={{ color: "var(--cream)", cursor: "pointer", textDecoration: "underline", textDecorationStyle: "dotted", textDecorationColor: "var(--cream-dim)" }}
              onClick={() => open(b.id, b.t, b.r, b.player)}
            >
              {b.player}
            </span>
            {" "}
            <span style={{ color: "var(--cream-dim)" }}>{b.bet}</span>
            {openKey === b.id && (
              <HoleScorecardModal
                player={b.player}
                tournament={openTournament}
                initialRound={openRound}
                loading={state?.loading ?? false}
                scorecard={state?.scorecard ?? null}
                message={state?.message}
                onClose={() => open(b.id, b.t, b.r, b.player)}
              />
            )}
          </span>
          <span className={b.status === "hit" ? "tsum win" : b.status === "miss" ? "tsum loss" : "tsum tbd"}>
            {b.status === "hit" ? "WIN" : b.status === "miss" ? "LOSS" : b.status === "live" ? "LIVE" : "TBD"}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function AdminPage() {
  const [passcode, setPasscode] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [lockError, setLockError] = useState("");
  const [bets, setBets] = useState<Bet[]>([]);
  const [mapping, setMapping] = useState<Mapping>(EMPTY_MAPPING);
  const [saveMsg, setSaveMsg] = useState("");
  const [tournRenameFrom, setTournRenameFrom] = useState("");
  const [tournRenameTo, setTournRenameTo] = useState("");
  const [tournRenameMsg, setTournRenameMsg] = useState("");

  const [importText, setImportText] = useState("");
  const [betsDate, setBetsDate] = useState(() => nowInCentral().dateStr);
  const [preview, setPreview] = useState<ParseResult | null>(null);
  const [importMsg, setImportMsg] = useState("");

  const [personalText, setPersonalText] = useState("");
  const [personalDate, setPersonalDate] = useState(() => nowInCentral().dateStr);
  const [personalPreview, setPersonalPreview] = useState<ParsePersonalResult | null>(null);
  const [personalMsg, setPersonalMsg] = useState("");

  const [winnerTournament, setWinnerTournament] = useState("");
  const [winnerSide, setWinnerSide] = useState<"Under" | "Over">("Under");
  const [winnerStrokes, setWinnerStrokes] = useState("");
  const [winnerCoursePar, setWinnerCoursePar] = useState("288");
  const [winnerOdds, setWinnerOdds] = useState("");
  const [winnerWagerDollars, setWinnerWagerDollars] = useState("");
  const [winnerDate, setWinnerDate] = useState(() => nowInCentral().dateStr);
  const [winnerMsg, setWinnerMsg] = useState("");
  // Team match-play points total (Presidents Cup/Ryder Cup) - same shape
  // as the Winning Score form above, minus the strokes-to-par conversion
  // step, since a points total has no course par to convert against.
  const [teamPointsTournament, setTeamPointsTournament] = useState("");
  const [teamPointsTeamName, setTeamPointsTeamName] = useState("");
  const [teamPointsSide, setTeamPointsSide] = useState<"Under" | "Over">("Over");
  const [teamPointsLine, setTeamPointsLine] = useState("");
  const [teamPointsOdds, setTeamPointsOdds] = useState("");
  const [teamPointsWagerDollars, setTeamPointsWagerDollars] = useState("");
  const [teamPointsDate, setTeamPointsDate] = useState(() => nowInCentral().dateStr);
  const [teamPointsMsg, setTeamPointsMsg] = useState("");

  const [forceMsg, setForceMsg] = useState("");
  const [tab, setTab] = useState<"bets" | "tournaments" | "parlays">("bets");
  const [newTournName, setNewTournName] = useState("");
  const [backupMsg, setBackupMsg] = useState("");

  const [archive, setArchive] = useState<Bet[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsMsg, setSettingsMsg] = useState("");
  const [liveParlays, setLiveParlays] = useState<Parlay[]>([]);
  const [parlayArchiveList, setParlayArchiveList] = useState<Parlay[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // Numeric-ish inputs (lat/lng, cut line) need to track the raw string
  // the person is typing, separately from the committed number - binding
  // the input's value straight to the parsed number means typing "36."
  // or "-" immediately snaps back to the last valid number (or NaN) on
  // re-render, silently eating the decimal point/minus sign and making
  // it impossible to type past a whole number or type a fresh negative.
  const [coordDrafts, setCoordDrafts] = useState<Record<string, string>>({});
  const [renameValue, setRenameValue] = useState("");
  const [renameOdds, setRenameOdds] = useState("");

  const [selectedLegIds, setSelectedLegIds] = useState<Set<string>>(new Set());
  // Groups (tournament+round) the user has manually clicked open/closed,
  // overriding the default of "already fully decided (WIN/LOSS) groups
  // start collapsed, anything still live/pending starts open" - otherwise
  // every round ever loaded piles up in this list forever (see the parlay
  // builder screen before this: a dozen fully-settled rounds from days ago
  // sitting open above the one round you actually want to pick legs from).
  const [builderGroupOverrides, setBuilderGroupOverrides] = useState<Set<string>>(new Set());
  // Tournament config cards in the Auto-sync setup tab (each one has ~15
  // fields) start collapsed to just the header, so the list is scannable
  // instead of forcing a long scroll through every field of every
  // tournament ever added just to find the one you want.
  const [expandedTournaments, setExpandedTournaments] = useState<Set<string>>(new Set());
  const [importMappingText, setImportMappingText] = useState("");
  const [importMappingMsg, setImportMappingMsg] = useState("");
  const [parlayLabel, setParlayLabel] = useState("");
  const [parlayOdds, setParlayOdds] = useState("");
  const [parlayWagerDollars, setParlayWagerDollars] = useState("");
  const [parlayDate, setParlayDate] = useState(() => nowInCentral().dateStr);
  const [parlayMsg, setParlayMsg] = useState("");

  function downloadBackup() {
    setBackupMsg("Preparing backup…");
    Promise.all([
      fetchFresh("/api/bets").then((r) => r.json()),
      fetchFresh("/api/archive").then((r) => r.json()),
      fetchFresh("/api/mapping").then((r) => r.json()),
    ]).then(([betsData, archiveData, mappingData]) => {
      const payload = {
        exportedAt: new Date().toISOString(),
        bets: betsData.bets || [],
        archive: archiveData.archive || [],
        mapping: mappingData.mapping || {},
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `golf-bet-board-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupMsg("Downloaded.");
      setTimeout(() => setBackupMsg(""), 3000);
    }).catch(() => setBackupMsg("Backup failed - try again."));
  }

  useEffect(() => {
    const stored = sessionStorage.getItem("bb_passcode");
    if (stored) {
      setPasscode(stored);
      setUnlocked(true);
    }
    fetchFresh("/api/bets").then((r) => r.json()).then((d) => setBets(d.bets || []));
    fetchFresh("/api/mapping").then((r) => r.json()).then((d) => setMapping(d.mapping || EMPTY_MAPPING));
    fetchFresh("/api/archive").then((r) => r.json()).then((d) => setArchive(d.archive || []));
    fetchFresh("/api/settings").then((r) => r.json()).then((d) => setSettings(d.settings || DEFAULT_SETTINGS));
    fetchFresh("/api/parlays").then((r) => r.json()).then((d) => setLiveParlays(d.parlays || []));
    fetchFresh("/api/parlay-archive").then((r) => r.json()).then((d) => setParlayArchiveList(d.archive || []));
  }, []);

  function tryUnlock() {
    setLockError("");
    // Dedicated, read-only passcode check (/api/auth) - deliberately NOT
    // /api/mapping, which does a full overwrite of the tournament mapping
    // store on every successful POST. Checking a passcode is never allowed
    // to double as a destructive write; see app/api/auth/route.ts.
    fetchFresh("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    }).then((r) => {
      if (r.ok) {
        setUnlocked(true);
        sessionStorage.setItem("bb_passcode", passcode);
      } else {
        setLockError("Wrong passcode");
      }
    });
  }

  const tournaments = Array.from(new Set([...Object.keys(mapping.tournaments), ...bets.map((b) => b.t)]));
  // Tournaments tab list: current/future events soonest-first, then past ones
  // most-recent-first, each split under month headers.
  const tournamentRows: { name: string; header?: string }[] = (() => {
    const g = groupTournamentsByMonth(tournaments, mapping.tournaments, nowInCentral().dateStr);
    const rows: { name: string; header?: string }[] = [];
    const push = (section: string, groups: { label: string; names: string[] }[]) =>
      groups.forEach((gr, gi) => gr.names.forEach((name, ni) =>
        rows.push({ name, header: ni === 0 ? (gi === 0 ? `${section} - ${gr.label}` : gr.label) : undefined })));
    push("Upcoming", g.upcoming);
    push("Past", g.past);
    g.undated.forEach((name, i) => rows.push({ name, header: i === 0 ? "No start date set" : undefined }));
    return rows;
  })();

  function addTournament() {
    const name = newTournName.trim();
    if (!name || mapping.tournaments[name]) return;
    setMapping((m) => ({ ...m, tournaments: { ...m.tournaments, [name]: { pgaId: "" } } }));
    setNewTournName("");
  }

  // Bulk-restore path for rebuilding the mapping after it's been wiped (or
  // for seeding a batch of tournaments at once) without clicking through
  // the full form once per tournament. Expects {"Tournament Name": {field:
  // value, ...}, ...} - a FIELD-LEVEL merge, same as updateTourn: only the
  // keys present in the pasted object are touched for that tournament, so
  // re-pasting the same batch is always safe, and pasting a partial update
  // for a tournament that already has other fields set (cutLine, a dpwt
  // sub-object, etc.) never wipes what's already there. Only updates local
  // state - still requires Save Mapping below to persist, same as every
  // other edit on this tab.
  function importMappingJson() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(importMappingText);
    } catch {
      setImportMappingMsg("Couldn't parse that as JSON - check for a stray comma or missing quote.");
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setImportMappingMsg('Expected an object like {"Tournament Name": {"venue": "...", ...}, ...}.');
      return;
    }
    const entries = Object.entries(parsed as Record<string, unknown>);
    setMapping((m) => {
      const nextTournaments = { ...m.tournaments };
      for (const [name, fields] of entries) {
        if (!fields || typeof fields !== "object") continue;
        nextTournaments[name] = { ...nextTournaments[name], pgaId: nextTournaments[name]?.pgaId ?? "", ...(fields as any) };
      }
      return { ...m, tournaments: nextTournaments };
    });
    setImportMappingMsg(`Merged ${entries.length} tournament(s) - click Save Mapping below to persist.`);
    setImportMappingText("");
    setTimeout(() => setImportMappingMsg(""), 6000);
  }

  function removeTournament(name: string) {
    setMapping((m) => {
      const next = { ...m.tournaments };
      delete next[name];
      return { ...m, tournaments: next };
    });
  }

  const roundGroups = Array.from(new Set(bets.map((b) => `${b.t}|||${b.r}`))).map((key) => {
    const [t, r] = key.split("|||");
    const groupBets = bets.filter((b) => b.t === t && b.r === r);
    const pending = groupBets.filter((b) => b.status === "pending" || b.status === "live").length;
    return { t, r, total: groupBets.length, pending, decided: groupBets.length - pending };
  });

  const archiveGroups = Array.from(new Set(archive.map((b) => `${b.t}|||${b.r}`))).map((key) => {
    const [t, r] = key.split("|||");
    const groupBets = archive.filter((b) => b.t === t && b.r === r);
    const wins = groupBets.filter((b) => b.status === "hit").length;
    const losses = groupBets.filter((b) => b.status === "miss").length;
    const currentDate = groupBets[0]?.loadedDate || "";
    return { t, r, total: groupBets.length, wins, losses, currentDate };
  });

  const [dateFixEdits, setDateFixEdits] = useState<Record<string, string>>({});
  const [expandedArchiveTourn, setExpandedArchiveTourn] = useState<string | null>(null);

  function restoreArchiveGroup(tourn: string, round: string) {
    fetchFresh("/api/archive", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, tournament: tourn, round }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          const restored = archive.filter((b) => b.t === tourn && b.r === round);
          setArchive((prev) => prev.filter((b) => !(b.t === tourn && b.r === round)));
          setBets((prev) => [...prev, ...restored.map(({ archivedAt, ...rest }) => rest as Bet)]);
          setForceMsg(`Restored ${d.restored} bet(s) to the live board.`);
        } else {
          setForceMsg("Failed - check passcode.");
        }
        setTimeout(() => setForceMsg(""), 4000);
      });
  }

  function fixArchiveGroupDate(tourn: string, round: string, newDate: string) {
    if (!newDate) return;
    fetchFresh("/api/archive", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, tournament: tourn, round, fixDate: newDate }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setArchive((prev) => prev.map((b) => (b.t === tourn && b.r === round ? { ...b, loadedDate: newDate } : b)));
          setForceMsg(`Updated ${d.updated} bet(s) to ${newDate}.`);
        } else {
          setForceMsg("Failed - check passcode.");
        }
        setTimeout(() => setForceMsg(""), 4000);
      });
  }

  function deleteArchiveGroup(tourn: string, round: string) {
    if (!confirm(`Permanently remove ${tourn} · ${round} from the recap? This can't be undone.`)) return;
    fetchFresh("/api/archive", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, tournament: tourn, round }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setArchive((prev) => prev.filter((b) => !(b.t === tourn && b.r === round)));
          setForceMsg(`Removed ${d.removed} bet(s) from the recap.`);
        } else {
          setForceMsg("Failed - check passcode.");
        }
        setTimeout(() => setForceMsg(""), 4000);
      });
  }

  function saveSettings() {
    fetchFresh("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, settings }),
    }).then((r) => {
      setSettingsMsg(r.ok ? "Saved." : "Save failed - check passcode.");
      setTimeout(() => setSettingsMsg(""), 3000);
    });
  }

  // Every bet currently visible for parlay-building, whether it's still
  // live on the board or already resolved and archived - a leg from an
  // already-decided round (like the ISCO example) still needs to show up
  // here so past-dated parlays can reference it. But once a tournament has
  // no live bets left at all (fully wrapped and archived), its old rounds
  // just clutter this list with events that are long over - so archived
  // bets only carry over for tournaments that still have at least one
  // live bet somewhere on the board.
  const liveTournaments = new Set(bets.map((b) => b.t));
  const pickableBets = [...bets, ...archive.filter((b) => liveTournaments.has(b.t))];

  function toggleLeg(betId: string) {
    setSelectedLegIds((prev) => {
      const next = new Set(prev);
      if (next.has(betId)) next.delete(betId);
      else next.add(betId);
      return next;
    });
  }

  function startRename(p: Parlay) {
    setRenamingId(p.id);
    setRenameValue(p.label);
    setRenameOdds(p.oddsPrice);
  }

  function saveRename(parlayId: string) {
    const label = renameValue.trim();
    const oddsPrice = renameOdds.trim();
    if (!label || !oddsPrice) return;
    fetchFresh("/api/parlays", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlayId, label, oddsPrice }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setLiveParlays((prev) => prev.map((p) => (p.id === parlayId ? { ...p, label, oddsPrice } : p)));
        setParlayArchiveList((prev) => prev.map((p) => (p.id === parlayId ? { ...p, label, oddsPrice } : p)));
      } else {
        setParlayMsg(d.error || "Save failed.");
        setTimeout(() => setParlayMsg(""), 3000);
      }
      setRenamingId(null);
    });
  }

  // Manually forces a parlay to WIN/LOSS/PUSH. If it's still live, moves it
  // into the archive immediately (for when Teddy already knows the outcome
  // rather than waiting for every leg to individually resolve). If it's
  // already archived, corrects it in place - e.g. a leg that auto-graded
  // wrong, or a leg that turned out to be a push on the sportsbook's end.
  function settleParlay(parlay: Parlay, result: "hit" | "miss" | "push") {
    fetchFresh("/api/parlays", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlayId: parlay.id, manualStatus: result }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setLiveParlays((prev) => prev.filter((p) => p.id !== parlay.id));
        setParlayArchiveList((prev) => {
          const withoutIt = prev.filter((p) => p.id !== parlay.id);
          return [...withoutIt, d.parlay];
        });
      } else {
        setParlayMsg(d.error || "Couldn't settle parlay.");
        setTimeout(() => setParlayMsg(""), 3000);
      }
    });
  }

  function reopenParlay(parlay: Parlay) {
    fetchFresh("/api/parlays", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlayId: parlay.id, reopen: true }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setParlayArchiveList((prev) => prev.filter((p) => p.id !== parlay.id));
        setLiveParlays((prev) => [...prev, d.parlay]);
      } else {
        setParlayMsg(d.error || "Couldn't reopen parlay.");
        setTimeout(() => setParlayMsg(""), 3000);
      }
    });
  }

  function deleteParlay(parlay: Parlay) {
    if (!confirm(`Delete "${parlay.label}"? This cannot be undone.`)) return;
    fetchFresh("/api/parlays", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlayId: parlay.id }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setLiveParlays((prev) => prev.filter((p) => p.id !== parlay.id));
        setParlayArchiveList((prev) => prev.filter((p) => p.id !== parlay.id));
      } else {
        setParlayMsg(d.error || "Couldn't delete parlay.");
        setTimeout(() => setParlayMsg(""), 3000);
      }
    });
  }

  function submitParlay() {
    const dollars = parseFloat(parlayWagerDollars);
    if (!parlayOdds.trim() || isNaN(dollars) || selectedLegIds.size === 0) {
      setParlayMsg("Add odds, a wager amount, and at least one leg first.");
      return;
    }
    const legs: ParlayLegRef[] = pickableBets
      .filter((b) => selectedLegIds.has(b.id))
      .map((b) => ({ betId: b.id, player: b.player, bet: b.bet, tournament: b.t, round: b.r }));
    const allLegsPersonal = pickableBets
      .filter((b) => selectedLegIds.has(b.id))
      .every((b) => b.personal === true);

    const parlay: Parlay = {
      id: "parlay_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      label: parlayLabel.trim() || `${legs.length} Pick Parlay`,
      legs,
      oddsPrice: parlayOdds.trim(),
      wagerDollars: dollars,
      wagerUnits: Math.round((dollars / (settings.unitSizeDollars || 50)) * 100) / 100,
      status: "pending",
      loadedDate: parlayDate,
      personal: allLegsPersonal,
    };

    fetchFresh("/api/parlays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlay }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setLiveParlays((prev) => [...prev, d.parlay]);
        setParlayMsg(`Added "${parlay.label}."`);
        setSelectedLegIds(new Set());
        setParlayLabel("");
        setParlayOdds("");
        setParlayWagerDollars("");
        setParlayDate(nowInCentral().dateStr);
      } else {
        setParlayMsg(d.error || "Failed to save.");
      }
      setTimeout(() => setParlayMsg(""), 4000);
    });
  }

  function forceArchive(tourn: string, round: string) {
    fetchFresh("/api/archive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, tournament: tourn, round }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setBets((prev) => prev.filter((b) => !(b.t === tourn && b.r === round)));
          setForceMsg(`Archived ${d.archived} bet(s) from ${tourn} ${round}.`);
        } else {
          setForceMsg("Failed - check passcode.");
        }
        setTimeout(() => setForceMsg(""), 4000);
      });
  }

  function deleteSingleBet(betId: string) {
    const updated = bets.filter((b) => b.id !== betId);
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: updated }),
    }).then((r) => {
      if (r.ok) {
        setBets(updated);
        setForceMsg("Bet removed from the live board.");
      } else {
        setForceMsg("Failed - check passcode.");
      }
      setTimeout(() => setForceMsg(""), 4000);
    });
  }

  function saveMapping() {
    fetchFresh("/api/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, mapping }),
    }).then((r) => {
      setSaveMsg(r.ok ? "Saved." : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 3000);
    });
  }

  // Builds and posts the patched mapping directly, rather than calling
  // setMapping (updateTourn) followed by saveMapping - those are two
  // separate state updates, and saveMapping would otherwise read the
  // mapping from a stale closure before React re-renders with the change.
  function forceLeaderboardLive(tourn: string) {
    const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const nextMapping: Mapping = {
      ...mapping,
      tournaments: {
        ...mapping.tournaments,
        [tourn]: { ...mapping.tournaments[tourn], pgaId: mapping.tournaments[tourn]?.pgaId || "", leaderboardLiveUntil: until },
      },
    };
    setMapping(nextMapping);
    fetchFresh("/api/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, mapping: nextMapping }),
    }).then((r) => {
      setSaveMsg(r.ok ? `Leaderboard forced live for ${tourn} for the next 24h.` : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 4000);
    });
  }

  // Keyed by tournament name, holds whatever's currently typed into that
  // tournament's "paste a capture" box before it's parsed.
  const [dpwtPasteDrafts, setDpwtPasteDrafts] = useState<Record<string, string>>({});

  // Parses a pasted getGolfTournamentGroupScores capture and merges it
  // into that tournament's roster - players merge in (new ones added,
  // existing ones left alone), hole pars only get set if this is the
  // first capture for that tournament (they shouldn't change week to
  // week within the same event, so a later paste's pars are just ignored
  // rather than silently overwriting a possibly-more-complete earlier
  // seed with a partial one).
  function parseDpwtCapture(tourn: string) {
    const raw = dpwtPasteDrafts[tourn] || "";
    let seed;
    try {
      seed = parseDpwtRosterCapture(raw);
    } catch (e: any) {
      setSaveMsg(e.message || "Couldn't parse that paste - make sure it's the raw JSON response, not a screenshot description.");
      setTimeout(() => setSaveMsg(""), 6000);
      return;
    }
    const existing = mapping.tournaments[tourn]?.dpwt;
    const nextDpwt = {
      eventId: existing?.eventId || "",
      holePars: existing?.holePars?.length ? existing.holePars : seed.holePars,
      players: { ...existing?.players, ...seed.players },
    };
    const nextMapping: Mapping = {
      ...mapping,
      tournaments: { ...mapping.tournaments, [tourn]: { ...mapping.tournaments[tourn], dpwt: nextDpwt } },
    };
    setMapping(nextMapping);
    setDpwtPasteDrafts((prev) => ({ ...prev, [tourn]: "" }));
    fetchFresh("/api/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, mapping: nextMapping }),
    }).then((r) => {
      setSaveMsg(r.ok ? `Added ${Object.keys(seed.players).length} player(s) to ${tourn}'s DP World Tour roster.` : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 5000);
    });
  }

  function updateDpwtEventId(tourn: string, eventId: string) {
    const nextMapping: Mapping = {
      ...mapping,
      tournaments: {
        ...mapping.tournaments,
        [tourn]: {
          ...mapping.tournaments[tourn],
          dpwt: { eventId, holePars: mapping.tournaments[tourn]?.dpwt?.holePars || [], players: mapping.tournaments[tourn]?.dpwt?.players || {} },
        },
      },
    };
    setMapping(nextMapping);
    fetchFresh("/api/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, mapping: nextMapping }),
    }).then((r) => {
      if (!r.ok) { setSaveMsg("Save failed - check passcode."); setTimeout(() => setSaveMsg(""), 4000); }
    });
  }

  // Keyed by tournament name - the tee-time table text pasted from the
  // DP World Tour site before it's parsed and applied.
  const [dpwtTeeTimeDrafts, setDpwtTeeTimeDrafts] = useState<Record<string, string>>({});
  // Off by default (only fills bets missing a time - safe to paste the
  // same table repeatedly without clobbering anything). Turning this on
  // is an explicit "yes, replace times that are already set too" - for
  // correcting a bad paste (wrong source page, bad timezone shift, etc),
  // not routine use.
  const [dpwtTeeTimeOverwrite, setDpwtTeeTimeOverwrite] = useState<Record<string, boolean>>({});

  // Matches parsed (time, playerName) entries against every live bet in
  // this tournament that's missing a time - regular and personal alike.
  // Kept as a fallback: regular bets on this tour normally get their tee
  // time automatically from DataGolf's own live data (converted to
  // Central directly - see convertDgEuroTeeTime in lib/dgEuroLiveModel.ts
  // and the auto-fill loop in app/api/sync/route.ts), so this manual path
  // is for personal plays (which the automatic fill doesn't touch) or a
  // country DataGolf's own host-country mapping doesn't cover yet. Unlike
  // the automatic fill, this does NOT convert timezones - it only
  // reformats DP World Tour's own 24-hour local display into a 12-hour
  // label, so a time entered here is still local to the tournament, not
  // Central. Same normalizeName-based fuzzy match (exact, then
  // last-name-only, then substring) as every other name matcher in this app.
  function applyDpwtTeeTimes(tourn: string) {
    const raw = dpwtTeeTimeDrafts[tourn] || "";
    const overwrite = !!dpwtTeeTimeOverwrite[tourn];
    const entries = parseDpwtTeeTimesText(raw);
    if (entries.length === 0) {
      setSaveMsg("Couldn't find any time+player rows in that paste - make sure it includes lines like '02:50 ... Lastname, Firstname'.");
      setTimeout(() => setSaveMsg(""), 6000);
      return;
    }

    function norm(s: string) { return normalizeName(s).toLowerCase(); }
    function findEntry(betPlayer: string) {
      const target = norm(betPlayer);
      const targetLast = target.split(" ").pop()!;
      let m = entries.find((e) => norm(e.playerName) === target);
      if (m) return m;
      const byLast = entries.filter((e) => norm(e.playerName).split(" ").pop() === targetLast);
      if (byLast.length === 1) return byLast[0];
      return entries.find((e) => norm(e.playerName).includes(target) || target.includes(norm(e.playerName))) || null;
    }

    let filled = 0;
    const nextBets = bets.map((b) => {
      if (b.t !== tourn) return b;
      if (b.time && !overwrite) return b;
      const match = findEntry(b.player);
      if (!match) return b;
      filled++;
      return { ...b, time: match.time };
    });

    if (filled === 0) {
      setSaveMsg(overwrite
        ? "Parsed the paste fine, but no bets in this tournament matched any of those names."
        : "Parsed the paste fine, but no bets in this tournament matched any of those names (or they already had times set - check 'Overwrite' to replace them).");
      setTimeout(() => setSaveMsg(""), 6000);
      return;
    }

    setBets(nextBets);
    setDpwtTeeTimeDrafts((prev) => ({ ...prev, [tourn]: "" }));
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: nextBets }),
    }).then((r) => {
      setSaveMsg(r.ok ? `Set tee times for ${filled} bet(s) in ${tourn}.` : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 5000);
    });
  }

  // Clears tee times on every regular (non-personal) bet in this
  // tournament, so the automatic DataGolf-based tee-time fill in
  // app/api/sync/route.ts picks them back up on its next pass and
  // re-fills them correctly - that auto-fill only ever fills a bet with
  // NO time at all, never revisits one that already has something set
  // (right or wrong), so this is the way to force a redo. Meant for
  // fixing a batch that went in wrong - e.g. via the paste tool below,
  // which reformats DP World Tour's own 24-hour local display into a
  // 12-hour label but does NOT convert timezones, unlike the automatic
  // fill.
  function clearDpwtTeeTimes(tourn: string) {
    let cleared = 0;
    const nextBets = bets.map((b) => {
      if (b.t !== tourn || b.personal || !b.time) return b;
      cleared++;
      return { ...b, time: "" };
    });
    if (cleared === 0) {
      setSaveMsg("No regular bets in this tournament currently have a time set.");
      setTimeout(() => setSaveMsg(""), 4000);
      return;
    }
    setBets(nextBets);
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: nextBets }),
    }).then((r) => {
      setSaveMsg(r.ok ? `Cleared ${cleared} tee time(s) in ${tourn} - they'll re-fill from DataGolf on the next sync.` : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 6000);
    });
  }

  // Maps the free-text courseType from CourseFactsPanel's data ("Tree-lined
  // Parkland", "Hybrid Links", "Ocean Links", ...) onto the constrained set
  // the Analysis page filters by. Simple keyword match - course facts
  // entries have always described type in plain English with "parkland"/
  // "links"/"desert" somewhere in the phrase, so this covers everything
  // currently loaded and should keep working as more courses get added.
  function classifyCourseType(raw: string): "parkland" | "links" | "desert" | "other" {
    const s = raw.toLowerCase();
    if (s.includes("link")) return "links";
    if (s.includes("desert")) return "desert";
    if (s.includes("parkland")) return "parkland";
    return "other";
  }

  // One-click backfill: for every tournament that has a CourseFactsPanel
  // entry loaded, set its Admin course-type dropdown from that data instead
  // of setting each one by hand. Only touches tournaments that don't already
  // have a course type set, so it won't clobber a deliberate manual
  // override - re-running it later (once more course facts get added) is
  // always safe.
  function autoFillCourseTypes() {
    const nextTournaments = { ...mapping.tournaments };
    const filled: string[] = [];
    for (const [name, facts] of Object.entries(COURSE_FACTS)) {
      const tm = nextTournaments[name];
      if (!tm) continue; // no such tournament in the mapping yet - nothing to set
      if (tm.courseType) continue; // don't override a value already set by hand
      nextTournaments[name] = { ...tm, courseType: classifyCourseType(facts.courseType) };
      filled.push(name);
    }
    if (filled.length === 0) {
      setSaveMsg("Nothing to fill - every tournament with course facts already has a course type set.");
      setTimeout(() => setSaveMsg(""), 4000);
      return;
    }
    const nextMapping: Mapping = { ...mapping, tournaments: nextTournaments };
    setMapping(nextMapping);
    fetchFresh("/api/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, mapping: nextMapping }),
    }).then((r) => {
      setSaveMsg(r.ok ? `Course type filled for: ${filled.join(", ")}.` : "Save failed - check passcode.");
      setTimeout(() => setSaveMsg(""), 5000);
    });
  }

  function fixTournamentNamePunctuation() {
    fetchFresh("/api/fix-tournament-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) {
          setSaveMsg(d.error || "Fix failed - check passcode.");
          setTimeout(() => setSaveMsg(""), 4000);
          return;
        }
        const totalChanged = d.betsChanged + d.archiveChanged + d.parlayLegsChanged;
        if (totalChanged === 0) {
          setSaveMsg("Nothing to merge - no duplicate-by-punctuation tournament names found.");
        } else {
          setSaveMsg(`Merged ${totalChanged} record(s): ${d.renamed.join("; ")}`);
          // Refetch everything this could have touched, rather than trying
          // to patch local state field-by-field for four different
          // collections.
          fetchFresh("/api/bets").then((r) => r.json()).then((d2) => setBets(d2.bets || []));
          fetchFresh("/api/archive").then((r) => r.json()).then((d2) => setArchive(d2.archive || []));
          fetchFresh("/api/parlays").then((r) => r.json()).then((d2) => setLiveParlays(d2.parlays || []));
          fetchFresh("/api/parlay-archive").then((r) => r.json()).then((d2) => setParlayArchiveList(d2.archive || []));
        }
        setTimeout(() => setSaveMsg(""), 8000);
      });
  }

  // Renames a tournament everywhere it's stored as a name - bets, archive,
  // both parlay collections, and its mapping.tournaments config (pgaId,
  // dpwt ids, course facts, dates, etc. all move over to the new name
  // intact). For when the tournament itself changes name mid-season (a
  // sponsorship swap, a venue-driven rebrand) rather than the
  // punctuation-only cleanup fixTournamentNamePunctuation handles above.
  function renameTournament() {
    const from = tournRenameFrom.trim();
    const to = tournRenameTo.trim();
    if (!from || !to) {
      setTournRenameMsg("Pick the tournament to rename and type the new name.");
      return;
    }
    fetchFresh("/api/rename-tournament", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, from, to }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!d.ok) {
          setTournRenameMsg(d.error || "Rename failed - check passcode.");
          setTimeout(() => setTournRenameMsg(""), 4000);
          return;
        }
        const totalChanged = d.betsChanged + d.archiveChanged + d.parlayLegsChanged;
        setTournRenameMsg(
          `Renamed "${d.from}" -> "${d.to}": ${totalChanged} record(s)` +
            (d.mappingMoved ? ", config moved over" : d.mappingSkipped ? `, but "${d.to}" already had its own config so the old config was dropped` : "") +
            "."
        );
        setTournRenameFrom("");
        setTournRenameTo("");
        // Same reasoning as fixTournamentNamePunctuation: this can touch
        // bets, archive, both parlay collections, and the mapping - just
        // refetch everything rather than patching four shapes of local
        // state by hand.
        fetchFresh("/api/bets").then((r) => r.json()).then((d2) => setBets(d2.bets || []));
        fetchFresh("/api/archive").then((r) => r.json()).then((d2) => setArchive(d2.archive || []));
        fetchFresh("/api/parlays").then((r) => r.json()).then((d2) => setLiveParlays(d2.parlays || []));
        fetchFresh("/api/parlay-archive").then((r) => r.json()).then((d2) => setParlayArchiveList(d2.archive || []));
        fetchFresh("/api/mapping").then((r) => r.json()).then((d2) => setMapping(d2.mapping || EMPTY_MAPPING));
        setTimeout(() => setTournRenameMsg(""), 8000);
      });
  }

  function submitWinnerBet() {
    const strokes = parseFloat(winnerStrokes);
    const coursePar = parseFloat(winnerCoursePar);
    const dollars = parseFloat(winnerWagerDollars);
    if (!winnerTournament || isNaN(strokes) || isNaN(coursePar) || !winnerOdds.trim() || isNaN(dollars)) {
      setWinnerMsg("Fill in the tournament, strokes, course par, odds, and wager first.");
      return;
    }
    const targetToPar = Math.round((strokes - coursePar) * 2) / 2; // keep .5 lines exact
    const targetDisplay = targetToPar === 0 ? "E" : targetToPar > 0 ? `+${targetToPar}` : `${targetToPar}`;
    const phrase = winnerSide === "Under" ? `Winning score ${targetDisplay} or better` : `Winning score ${targetDisplay} or worse`;

    const newBet: Bet = {
      id: "b_winner_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      t: winnerTournament,
      r: "Tournament Score",
      time: "",
      player: "Field",
      bet: phrase,
      stat: null,
      thru: null,
      status: "pending",
      autoEnabled: true,
      auto: null,
      oddsLine: `${winnerSide} ${winnerStrokes}`,
      oddsPrice: winnerOdds.trim(),
      oddsUnits: String(Math.round((dollars / (settings.unitSizeDollars || 50)) * 100) / 100),
      loadedDate: winnerDate,
    };

    fetchFresh("/api/bets")
      .then((r) => r.json())
      .then((d) => {
        const current: Bet[] = d.bets || [];
        const merged = [...current, newBet];
        return fetchFresh("/api/bets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode, bets: merged }),
        }).then((r) => ({ r, merged }));
      })
      .then(({ r, merged }) => {
        if (r.ok) {
          setBets(merged);
          setWinnerMsg(`Added. Tracks the current tournament leader until you settle it by hand.`);
          setWinnerStrokes("");
          setWinnerOdds("");
          setWinnerWagerDollars("");
          setWinnerDate(nowInCentral().dateStr);
        } else {
          setWinnerMsg("Failed to save - check passcode.");
        }
        setTimeout(() => setWinnerMsg(""), 5000);
      });
  }

  function submitTeamPointsBet() {
    const line = parseFloat(teamPointsLine);
    const dollars = parseFloat(teamPointsWagerDollars);
    if (!teamPointsTournament || !teamPointsTeamName.trim() || isNaN(line) || !teamPointsOdds.trim() || isNaN(dollars)) {
      setTeamPointsMsg("Fill in the tournament, team name, points line, odds, and wager first.");
      return;
    }
    const phrase = teamPointsSide === "Over" ? `Points Over ${teamPointsLine}` : `Points Under ${teamPointsLine}`;

    const newBet: Bet = {
      id: "b_teampts_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      t: teamPointsTournament,
      r: "Team Points",
      time: "",
      player: teamPointsTeamName.trim(),
      bet: phrase,
      stat: null,
      thru: null,
      status: "pending",
      autoEnabled: false, // no live data source for team match-play points yet - graded entirely by hand
      auto: null,
      oddsLine: `${teamPointsSide} ${teamPointsLine}`,
      oddsPrice: teamPointsOdds.trim(),
      oddsUnits: String(Math.round((dollars / (settings.unitSizeDollars || 50)) * 100) / 100),
      loadedDate: teamPointsDate,
    };

    fetchFresh("/api/bets")
      .then((r) => r.json())
      .then((d) => {
        const current: Bet[] = d.bets || [];
        const merged = [...current, newBet];
        return fetchFresh("/api/bets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode, bets: merged }),
        }).then((r) => ({ r, merged }));
      })
      .then(({ r, merged }) => {
        if (r.ok) {
          setBets(merged);
          setTeamPointsMsg(`Added. No auto-tracking for this yet - update the stat box or WIN/LOSS by hand as the matches play out.`);
          setTeamPointsTeamName("");
          setTeamPointsLine("");
          setTeamPointsOdds("");
          setTeamPointsWagerDollars("");
          setTeamPointsDate(nowInCentral().dateStr);
        } else {
          setTeamPointsMsg("Failed to save - check passcode.");
        }
        setTimeout(() => setTeamPointsMsg(""), 5000);
      });
  }

  function previewImport() {
    setImportMsg("");
    const parLookup = (t: string, round: string, player: string, segment?: "front9" | "back9") =>
      resolveRoundPar(mapping.tournaments[t], round, player, segment);
    setPreview(parseCombinedText(importText, betsDate, parLookup));
  }

  function confirmImport() {
    if (!preview || preview.bets.length === 0) return;

    const liveIds = new Set(bets.map((b) => b.id));
    fetchFresh("/api/bets")
      .then((r) => r.json())
      .then((d) => {
        const current: Bet[] = d.bets || [];
        const merged = [...current, ...preview.bets];
        return fetchFresh("/api/bets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode, bets: merged }),
        }).then((r) => ({ r, merged }));
      })
      .then(({ r, merged }) => {
        if (r.ok) {
          setImportMsg(`Added ${preview.bets.length} bet(s) with odds attached. Anything still unresolved from before stays on the board too.`);
          setBets(merged);
          setPreview(null);
          setImportText("");
          setBetsDate(nowInCentral().dateStr);
        } else {
          setImportMsg("Failed to save - check passcode.");
        }
      });
  }

  function previewPersonal() {
    setPersonalMsg("");
    setPersonalPreview(parsePersonalText(personalText, personalDate, mapping));
  }

  function confirmPersonal() {
    if (!personalPreview || personalPreview.bets.length === 0) return;

    fetchFresh("/api/bets")
      .then((r) => r.json())
      .then((d) => {
        const current: Bet[] = d.bets || [];
        const merged = [...current, ...personalPreview.bets];
        return fetchFresh("/api/bets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode, bets: merged }),
        }).then((r) => ({ r, merged }));
      })
      .then(({ r, merged }) => {
        if (r.ok) {
          setPersonalMsg(`Added ${personalPreview.bets.length} personal play(s) to "TedBeans Plays."`);
          setBets(merged);
          setPersonalPreview(null);
          setPersonalText("");
          setPersonalDate(nowInCentral().dateStr);
        } else {
          setPersonalMsg("Failed to save - check passcode.");
        }
      });
  }

  const [draggedBetId, setDraggedBetId] = useState<string | null>(null);
  const [draggedParlayId, setDraggedParlayId] = useState<string | null>(null);

  // Reorders a tournament's personal straight bets only - assigns fresh
  // personalOrder values (0, 1, 2, ...) to just that tournament's personal
  // bets, leaving every other bet's order untouched. Unordered bets sort by
  // their existing array position until the first time you actually drag
  // something (see lib/personalOrder.ts).
  function reorderPersonalBets(tourn: string, draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const tournBets = sortByPersonalOrder(bets.filter((b) => b.personal && b.t === tourn));
    const fromIdx = tournBets.findIndex((b) => b.id === draggedId);
    const toIdx = tournBets.findIndex((b) => b.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const reordered = [...tournBets];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const orderMap = new Map(reordered.map((b, i) => [b.id, i]));
    const updated = bets.map((b) => (orderMap.has(b.id) ? { ...b, personalOrder: orderMap.get(b.id) } : b));
    setBets(updated);
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: updated }),
    });
  }

  // Hidden is purely a live-board display toggle - the bet keeps syncing
  // and grading normally in the background, and still works as a parlay
  // leg, since it's just filtered out of the standalone straight-bets list.
  function togglePersonalHidden(betId: string) {
    const updated = bets.map((b) => (b.id === betId ? { ...b, hidden: !b.hidden } : b));
    setBets(updated);
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: updated }),
    });
  }

  function archivePersonalBet(betId: string) {
    fetchFresh("/api/bets", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, betId }),
    }).then((r) => r.json()).then((d) => {
      if (d.ok) {
        setBets((prev) => prev.filter((b) => b.id !== betId));
      }
    });
  }

  // Bulk one-click fix for the known gap where personal plays need a
  // REGULAR bet loaded for the same tournament before sync's own
  // pending->live promotion ever fires (see lib/seed.ts's
  // personalManualLive comment). Only touches bets currently "pending" -
  // leaves anything already hit/miss/manually-live alone. Sets
  // personalManualLive too, so the very next sync pass's demotion check
  // doesn't just flip it straight back.
  function forcePersonalTournamentLive(tourn: string) {
    const updated = bets.map((b) =>
      b.personal && b.t === tourn && b.status === "pending"
        ? { ...b, status: "live" as const, personalManualLive: true }
        : b
    );
    setBets(updated);
    fetchFresh("/api/bets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, bets: updated }),
    });
  }

  function reorderPersonalParlays(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const personalOnly = sortByPersonalOrder(liveParlays.filter((p) => p.personal));
    const fromIdx = personalOnly.findIndex((p) => p.id === draggedId);
    const toIdx = personalOnly.findIndex((p) => p.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const reordered = [...personalOnly];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const orderMap = new Map(reordered.map((p, i) => [p.id, i]));
    const updated = liveParlays.map((p) => (orderMap.has(p.id) ? { ...p, personalOrder: orderMap.get(p.id) } : p));
    setLiveParlays(updated);
    fetchFresh("/api/parlays", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode, parlays: updated }),
    });
  }

  // Fixes a typo'd player name across every bet with an exact match -
  // live and archived alike. Edits bet.player in place rather than
  // deleting/recreating, so parlay legs (which reference a bet by its
  // stable id, not by name - see lib/parlay.ts) keep working without
  // needing to be rebuilt, and any bet whose name matching was failing
  // because of the typo starts matching correctly again too.
  const [renameFrom, setRenameFrom] = useState("");
  const [renameTo, setRenameTo] = useState("");
  function renamePlayer() {
    const from = renameFrom.trim();
    const to = renameTo.trim();
    if (!from || !to) {
      setImportMsg("Enter both the current (typo'd) name and the corrected name.");
      return;
    }
    const liveFixed = bets.map((b) => (b.player === from ? { ...b, player: to } : b));
    const archiveFixed = archive.map((b) => (b.player === from ? { ...b, player: to } : b));
    const liveChanged = liveFixed.filter((b, i) => b.player !== bets[i]?.player).length;
    const archiveChanged = archiveFixed.filter((b, i) => b.player !== archive[i]?.player).length;
    const total = liveChanged + archiveChanged;

    if (total === 0) {
      setImportMsg(`No bets found with player name exactly "${from}" - check spelling/capitalization.`);
      return;
    }

    Promise.all([
      fetchFresh("/api/bets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode, bets: liveFixed }),
      }),
      fetchFresh("/api/archive", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode, archive: archiveFixed }),
      }),
    ]).then(([r1, r2]) => {
      if (r1.ok && r2.ok) {
        setBets(liveFixed);
        setArchive(archiveFixed);
        setImportMsg(`Renamed "${from}" to "${to}" on ${total} bet(s) (parlay legs referencing them are unaffected - they'll show the corrected name automatically).`);
        setRenameFrom("");
        setRenameTo("");
      } else {
        setImportMsg("Save failed - check passcode.");
      }
    });
  }

  function backfillMissingUnits() {
    const liveFixed = bets.map((b) =>
      b.oddsPrice && !b.oddsUnits ? { ...b, oddsUnits: String(defaultUnitsToWinOne(b.oddsPrice)) } : b
    );
    const archiveFixed = archive.map((b) =>
      b.oddsPrice && !b.oddsUnits ? { ...b, oddsUnits: String(defaultUnitsToWinOne(b.oddsPrice)) } : b
    );
    const liveChanged = liveFixed.filter((b, i) => b.oddsUnits !== bets[i]?.oddsUnits).length;
    const archiveChanged = archiveFixed.filter((b, i) => b.oddsUnits !== archive[i]?.oddsUnits).length;

    Promise.all([
      fetchFresh("/api/bets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode, bets: liveFixed }),
      }),
      fetchFresh("/api/archive", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode, archive: archiveFixed }),
      }),
    ]).then(([r1, r2]) => {
      if (r1.ok && r2.ok) {
        setBets(liveFixed);
        setArchive(archiveFixed);
        setImportMsg(`Backfilled units on ${liveChanged + archiveChanged} bet(s) using the odds price (risk-to-win-1 default).`);
      } else {
        setImportMsg("Failed - check passcode.");
      }
      setTimeout(() => setImportMsg(""), 5000);
    });
  }

  if (!unlocked) {
    return (
      <main style={{ maxWidth: 420, margin: "80px auto", textAlign: "center" }}>
        <h1><GolfFlagIcon />Golf <span>Tracker</span></h1>
        <div className="subline" style={{ marginBottom: 20 }}>Auto-sync setup</div>
        <div className="lock" style={{ justifyContent: "center" }}>
          <input
            type="password"
            placeholder="passcode"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && tryUnlock()}
          />
          <button onClick={tryUnlock}>Unlock</button>
        </div>
        {lockError && <div className="lock-error">{lockError}</div>}
      </main>
    );
  }

  return (
    <main className="admin-main">
      <div style={{ marginBottom: 16 }}>
        <Link href="/" className="admin-link">← back to board</Link>
      </div>

      <div className="card" style={{ marginBottom: 20, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <div className="player" style={{ fontSize: 14 }}>Backup</div>
          <div className="subline" style={{ marginTop: 2 }}>Downloads everything - bets, recap history, and mapping - as one file.</div>
        </div>
        <button className="add-btn-inline" onClick={downloadBackup}>Download backup</button>
      </div>
      {backupMsg && <div className="subline" style={{ marginBottom: 16 }}>{backupMsg}</div>}

      <div style={{ display: "flex", gap: 8, marginBottom: 24 }}>
        <button className={tab === "bets" ? "add-btn-inline" : "recap-btn"} onClick={() => setTab("bets")}>
          Bets
        </button>
        <button className={tab === "tournaments" ? "add-btn-inline" : "recap-btn"} onClick={() => setTab("tournaments")}>
          Tournaments
        </button>
        <button className={tab === "parlays" ? "add-btn-inline" : "recap-btn"} onClick={() => setTab("parlays")}>
          Parlays
        </button>
      </div>

      {tab === "bets" && (
      <>
      <h1 style={{ marginBottom: 4 }}>Load tonight's bets</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        One paste, bet description and odds together - a "Tournament Round N"
        header line, then one line per bet: "[TIME] Player **Over/Under** Line
        [Greens/Birdies/Bogeys/Pars] Price (BOOK) for X units". TIME is
        optional - if tee times aren't posted yet, just start the line with
        the player's name; it'll get filled in automatically once tee times
        are available (see the Tee Times section on the Tournaments tab).
        BOOK can be any sportsbook code - DK (DraftKings), CZR (Caesars), FD
        (FanDuel), etc - whichever book actually had the line. The
        plain-English description (e.g. "11+ pars") is derived automatically
        from the line and side. Score bets need a round par set on the
        Tournaments tab first to convert raw strokes to to-par terms. This
        adds to the board - anything still unresolved from a prior round
        (like a suspended round) stays visible until it's decided.
      </div>
      <label style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
        These bets are for (recap date - set this to when the round is
        actually played, not necessarily today, e.g. pasting Round 4 the
        night before)
        <input
          type="date"
          value={betsDate}
          onChange={(e) => setBetsDate(e.target.value)}
          style={{
            display: "block", width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)",
            border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
            fontSize: 13, padding: "8px 10px", borderRadius: 3,
          }}
        />
      </label>
      <div className="desktop-grid desktop-grid-tight" style={{ marginBottom: 12 }}>
      <div style={{ padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 4, display: "flex", alignItems: "center" }}>
        <button className="add-btn-inline" onClick={backfillMissingUnits}>
          Backfill missing units on existing bets
        </button>
      </div>

      <div style={{ padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 4 }}>
        <div className="subline" style={{ marginBottom: 8 }}>
          Fix a typo'd player name (live and archived bets) - edits the name in place, so parlays
          referencing that bet don't need to be rebuilt.
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="text"
            value={renameFrom}
            onChange={(e) => setRenameFrom(e.target.value)}
            placeholder="Current (typo'd) name, e.g. Jacob Bridgemen"
            style={{
              flex: "1 1 200px", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
              padding: "6px 8px", borderRadius: 3,
            }}
          />
          <input
            type="text"
            value={renameTo}
            onChange={(e) => setRenameTo(e.target.value)}
            placeholder="Corrected name, e.g. Jacob Bridgeman"
            style={{
              flex: "1 1 200px", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
              padding: "6px 8px", borderRadius: 3,
            }}
          />
          <button className="add-btn-inline" onClick={renamePlayer}>Rename</button>
        </div>
      </div>
      </div>
      <textarea
        value={importText}
        onChange={(e) => setImportText(e.target.value)}
        placeholder={"Scottish Open Round 4\nTommy Fleetwood **Over** 11.5 Pars -135 (DK) for 1.35 units\n6:55 AM Rory McIlroy **Over** 10.5 Pars -122 (DK) for 1.22 units\n7:28 AM Ryan Gerard **Under** 69.5 -114 (CZR) for 1.15 units\n..."}
        rows={10}
        style={{
          width: "100%", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
          padding: "10px", borderRadius: 4, marginBottom: 8, resize: "vertical",
        }}
      />
      <button className="add-btn-inline" onClick={previewImport} style={{ marginRight: 8 }}>
        Preview
      </button>

      {preview && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="player" style={{ marginBottom: 8 }}>
            {preview.bets.length} bet{preview.bets.length === 1 ? "" : "s"} parsed
          </div>
          {preview.bets.map((b) => (
            <div key={b.id} className="bet-text" style={{ marginBottom: 4 }}>
              {b.t} · {b.r} · {b.time || "tee time TBD"} · <b style={{ color: "var(--cream)" }}>{b.player}</b> · {b.bet} · {b.oddsLine} · {b.sportsbook || "DK"} {b.oddsPrice ?? "—"} · {b.oddsUnits}u
            </div>
          ))}
          {preview.warnings.length > 0 && (
            <div style={{ marginTop: 10 }}>
              {preview.warnings.map((w, i) => (
                <div key={i} className="lock-error" style={{ marginBottom: 4 }}>{w}</div>
              ))}
            </div>
          )}
          <button
            className="add-btn-inline"
            onClick={confirmImport}
            disabled={preview.bets.length === 0}
            style={{ marginTop: 12, width: "100%", padding: 10 }}
          >
            Add these {preview.bets.length} bets to the board
          </button>
        </div>
      )}
      {importMsg && <div className="subline" style={{ marginTop: 8 }}>{importMsg}</div>}

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>Add a tournament-long bet</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        For bets on the eventual winning score (not tied to one player or
        round). Tracks the current tournament leader's live score-to-par
        automatically, but never grades itself - settle it by hand once the
        tournament actually finishes.
      </div>
      <div className="card" style={{ marginBottom: 20 }}>
        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Tournament
          <select
            value={winnerTournament}
            onChange={(e) => setWinnerTournament(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          >
            <option value="">— choose —</option>
            {tournaments.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>

        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <label style={{ flex: 1, fontSize: 12 }}>
            Side
            <select
              value={winnerSide}
              onChange={(e) => setWinnerSide(e.target.value as "Under" | "Over")}
              style={{
                width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                padding: "8px 10px", borderRadius: 3,
              }}
            >
              <option value="Under">Under</option>
              <option value="Over">Over</option>
            </select>
          </label>
          <label style={{ flex: 1, fontSize: 12 }}>
            Line (total strokes, e.g. 268.5)
            <input
              placeholder="268.5"
              value={winnerStrokes}
              onChange={(e) => setWinnerStrokes(e.target.value)}
              style={{
                width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                padding: "8px 10px", borderRadius: 3,
              }}
            />
          </label>
        </div>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Course total par (4 rounds - default 288 = par 72 x 4)
          <input
            value={winnerCoursePar}
            onChange={(e) => setWinnerCoursePar(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
          {winnerStrokes && !isNaN(parseFloat(winnerStrokes)) && !isNaN(parseFloat(winnerCoursePar)) && (
            <div className="subline" style={{ marginTop: 4, textTransform: "none", letterSpacing: 0 }}>
              = target {Math.round((parseFloat(winnerStrokes) - parseFloat(winnerCoursePar)) * 2) / 2 > 0 ? "+" : ""}
              {Math.round((parseFloat(winnerStrokes) - parseFloat(winnerCoursePar)) * 2) / 2} to par
            </div>
          )}
        </label>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Odds (e.g. -112)
          <input
            placeholder="-112"
            value={winnerOdds}
            onChange={(e) => setWinnerOdds(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Wager ($)
          <input
            type="number"
            placeholder="25"
            value={winnerWagerDollars}
            onChange={(e) => setWinnerWagerDollars(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <label style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
          Date
          <input
            type="date"
            value={winnerDate}
            onChange={(e) => setWinnerDate(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <button className="add-btn-inline" onClick={submitWinnerBet} style={{ width: "100%", padding: 10 }}>
          Add bet
        </button>
        {winnerMsg && <div className="subline" style={{ marginTop: 8 }}>{winnerMsg}</div>}
      </div>

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>Add a team points bet</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        For team match-play total-points lines (Presidents Cup, Ryder Cup).
        No live data source for this yet, so it's never auto-tracked -
        update the stat box or the WIN/IN PROGRESS/LOSS buttons by hand as
        sessions finish.
      </div>
      <div className="card" style={{ marginBottom: 20 }}>
        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Tournament
          <select
            value={teamPointsTournament}
            onChange={(e) => setTeamPointsTournament(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          >
            <option value="">— choose —</option>
            {tournaments.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Team name (e.g. Team USA)
          <input
            placeholder="Team USA"
            value={teamPointsTeamName}
            onChange={(e) => setTeamPointsTeamName(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <label style={{ flex: 1, fontSize: 12 }}>
            Side
            <select
              value={teamPointsSide}
              onChange={(e) => setTeamPointsSide(e.target.value as "Under" | "Over")}
              style={{
                width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                padding: "8px 10px", borderRadius: 3,
              }}
            >
              <option value="Over">Over</option>
              <option value="Under">Under</option>
            </select>
          </label>
          <label style={{ flex: 1, fontSize: 12 }}>
            Line (points, e.g. 16.5)
            <input
              placeholder="16.5"
              value={teamPointsLine}
              onChange={(e) => setTeamPointsLine(e.target.value)}
              style={{
                width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                padding: "8px 10px", borderRadius: 3,
              }}
            />
          </label>
        </div>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Odds (e.g. -150)
          <input
            placeholder="-150"
            value={teamPointsOdds}
            onChange={(e) => setTeamPointsOdds(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Wager ($)
          <input
            type="number"
            placeholder="25"
            value={teamPointsWagerDollars}
            onChange={(e) => setTeamPointsWagerDollars(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <label style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
          Date
          <input
            type="date"
            value={teamPointsDate}
            onChange={(e) => setTeamPointsDate(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>

        <button className="add-btn-inline" onClick={submitTeamPointsBet} style={{ width: "100%", padding: 10 }}>
          Add bet
        </button>
        {teamPointsMsg && <div className="subline" style={{ marginTop: 8 }}>{teamPointsMsg}</div>}
      </div>

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>TedBeans Plays</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Your own personal props — outright Winner, Top N finish, Make Cut,
        H2H matchups, and now round-scoped stat bets (Score, Greens,
        Fairways, Birdies, Bogeys, Pars). Kept in their own section on the
        live board and recap tab, never mixed into the regular calendar.
        Tournament-long plays: just the tournament name on its own line, no
        round header. Round-scoped stat bets: "Round N" is optional (defaults
        to Round 1 if omitted). No bold markers needed — just plain text.
      </div>
      <div className="bet-text" style={{ marginBottom: 12, whiteSpace: "pre-wrap" }}>
        {"The Open Championship\nWyndham Clark Top 10 +450 (DK) for 25 units\nAkshay Bhatia Winner +8000 (DK) for 10 units\nSomeone Else Make Cut -200 (DK) for 5 units\nWyndham Clark vs Jon Rahm Round 1 +110 (DK) for 1 unit\nTommy Fleetwood Over 11.5 Pars -135 (DK) for 1.35 units\nMaverick McNealy Round 2 Under 8.5 Fairways +112 (DK) for 1 unit"}
      </div>
      <div className="subline" style={{ marginBottom: 12 }}>
        Winner and Top N show a live leaderboard position but settle by
        hand. Make Cut auto-grades once round 2 is finished (set the
        tournament's cut line on the Tournaments tab first). H2H auto-grades
        on whoever is named first having the better score for the stated
        scope. Round-stat bets (Over/Under X.X Greens/Fairways/Birdies/Bogeys/Pars,
        or just a raw stroke line for Score) sync and auto-grade exactly like
        regular nightly bets.
      </div>
      <label style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
        These plays are for (recap date)
        <input
          type="date"
          value={personalDate}
          onChange={(e) => setPersonalDate(e.target.value)}
          style={{
            display: "block", width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)",
            border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
            fontSize: 13, padding: "8px 10px", borderRadius: 3,
          }}
        />
      </label>
      <textarea
        value={personalText}
        onChange={(e) => setPersonalText(e.target.value)}
        placeholder={"The Open Championship\nWyndham Clark Top 10 +450 (DK) for 25 units\nTommy Fleetwood Round 1 Over 11.5 Pars -135 (DK) for 1.35 units\n..."}
        rows={6}
        style={{
          width: "100%", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
          padding: "10px", borderRadius: 4, marginBottom: 8, resize: "vertical",
        }}
      />
      <button className="add-btn-inline" onClick={previewPersonal} style={{ marginRight: 8 }}>
        Preview
      </button>

      {personalPreview && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="player" style={{ marginBottom: 8 }}>
            {personalPreview.bets.length} personal play{personalPreview.bets.length === 1 ? "" : "s"} parsed
          </div>
          {personalPreview.bets.map((b) => (
            <div key={b.id} className="bet-text" style={{ marginBottom: 4 }}>
              {b.t} · <b style={{ color: "var(--cream)" }}>{b.player}</b> · {b.bet} · {b.sportsbook || "DK"} {b.oddsPrice ?? "—"} · {b.oddsUnits}u
            </div>
          ))}
          {personalPreview.warnings.length > 0 && (
            <div style={{ marginTop: 10 }}>
              {personalPreview.warnings.map((w, i) => (
                <div key={i} className="lock-error" style={{ marginBottom: 4 }}>{w}</div>
              ))}
            </div>
          )}
          <button
            className="add-btn-inline"
            onClick={confirmPersonal}
            disabled={personalPreview.bets.length === 0}
            style={{ marginTop: 12, width: "100%", padding: 10 }}
          >
            Add these {personalPreview.bets.length} play(s) to TedBeans Plays
          </button>
        </div>
      )}
      {personalMsg && <div className="subline" style={{ marginTop: 8 }}>{personalMsg}</div>}

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>Manage TedBeans Plays</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Drag to reorder how these show up on the live board - grouped by
        tournament for straight bets, separately for parlays. Hiding a
        straight bet only removes it from the live board's straight-bets
        list; it keeps syncing and grading normally in the background, and
        still works exactly the same as a parlay leg.
      </div>

      <div className="desktop-grid desktop-grid-tight" style={{ marginBottom: 20 }}>
      <div style={{ padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 4 }}>
        <button className="add-btn-inline" onClick={fixTournamentNamePunctuation}>
          Merge duplicate tournament buckets (punctuation)
        </button>
        <span className="subline" style={{ display: "block", marginTop: 4 }}>
          If the same tournament shows up as two separate groups below - e.g.
          "FedEx St. Jude Championship:" and "FedEx St. Jude Championship" -
          this merges them by stripping the stray trailing punctuation. Safe
          to click even if nothing needs fixing.
        </span>
      </div>

      </div>

      {Object.entries(
        bets.filter((b) => b.personal).reduce((acc: Record<string, Bet[]>, b) => {
          (acc[b.t] = acc[b.t] || []).push(b);
          return acc;
        }, {})
      ).map(([tourn, tournBets]) => (
        <div key={tourn} className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div className="player" style={{ fontSize: 13 }}>{tourn}</div>
            {tournBets.some((b) => b.status === "pending") && (
              <button className="recap-btn" style={{ fontSize: 9, padding: "4px 8px" }} onClick={() => forcePersonalTournamentLive(tourn)}>
                Force live (no regular bet loaded yet)
              </button>
            )}
          </div>
          {sortByPersonalOrder(tournBets).map((b) => (
            <div
              key={b.id}
              draggable
              onDragStart={() => setDraggedBetId(b.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => draggedBetId && reorderPersonalBets(tourn, draggedBetId, b.id)}
              style={{
                display: "flex", alignItems: "center", gap: 8, padding: "6px 4px",
                marginBottom: 4, cursor: "grab", opacity: b.hidden ? 0.5 : 1,
                borderRadius: 3, background: draggedBetId === b.id ? "rgba(228,190,74,0.08)" : "transparent",
              }}
            >
              <span style={{ color: "var(--cream-dim)", fontSize: 14 }}>⠿</span>
              <span style={{ color: "var(--cream)", fontSize: 12, flex: 1 }}>
                {b.player} · {b.bet}
                {b.r && !b.r.includes("TedBeans") && (
                  <span style={{ color: "var(--gold-bright)", fontSize: 10, marginLeft: 6 }}>{b.r}</span>
                )}
              </span>
              {b.hidden && <span className="subline" style={{ margin: 0, fontSize: 10 }}>hidden</span>}
              <button className="recap-btn" style={{ fontSize: 9, padding: "4px 8px" }} onClick={() => togglePersonalHidden(b.id)}>
                {b.hidden ? "Unhide" : "Hide"}
              </button>
              <button className="resume-btn" style={{ fontSize: 9, padding: "4px 8px" }} onClick={() => archivePersonalBet(b.id)}>
                Archive
              </button>
            </div>
          ))}
        </div>
      ))}

      {liveParlays.filter((p) => p.personal).length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="player" style={{ fontSize: 13, marginBottom: 8 }}>Personal parlays</div>
          {sortByPersonalOrder(liveParlays.filter((p) => p.personal)).map((p) => (
            <div
              key={p.id}
              draggable
              onDragStart={() => setDraggedParlayId(p.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => draggedParlayId && reorderPersonalParlays(draggedParlayId, p.id)}
              style={{
                display: "flex", alignItems: "center", gap: 8, padding: "6px 4px",
                marginBottom: 4, cursor: "grab", borderRadius: 3,
                background: draggedParlayId === p.id ? "rgba(228,190,74,0.08)" : "transparent",
              }}
            >
              <span style={{ color: "var(--cream-dim)", fontSize: 14 }}>⠿</span>
              <span style={{ color: "var(--cream)", fontSize: 12, flex: 1 }}>{p.label}</span>
            </div>
          ))}
        </div>
      )}

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>Live board rounds</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Rounds archive to the recap automatically once every bet in them is
        decided. Use this only if one will never fully resolve (withdrawal,
        etc.) and you want to file it away manually.
      </div>
      <div className="desktop-grid">
      {roundGroups.map((g) => (
        <div key={`${g.t}|||${g.r}`} className="card" style={{ marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div className="player" style={{ fontSize: 14 }}>{g.t} · {g.r}</div>
              <div className="subline" style={{ marginTop: 2 }}>{g.decided} decided · {g.pending} still pending/live</div>
            </div>
            <button className="add-btn-inline" onClick={() => forceArchive(g.t, g.r)}>
              Force archive
            </button>
          </div>
          <div style={{ marginTop: 10 }}>
            {bets.filter((b) => b.t === g.t && b.r === g.r).map((b) => (
              <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, marginBottom: 4 }}>
                <span>
                  <span style={{ color: "var(--cream)" }}>{b.player}</span>{" "}
                  <span style={{ color: "var(--cream-dim)" }}>{b.bet}</span>
                </span>
                <button
                  onClick={() => confirm(`Remove ${b.player} - "${b.bet}" from the live board? This can't be undone.`) && deleteSingleBet(b.id)}
                  style={{ background: "none", border: "none", color: "var(--clay)", fontSize: 11, cursor: "pointer", padding: "2px 6px" }}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
      </div>
      {forceMsg && <div className="subline" style={{ marginBottom: 8 }}>{forceMsg}</div>}

      <h1 style={{ marginTop: 36, marginBottom: 4 }}>Archived rounds</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Everything currently sitting in the recap. Restore a round to bring
        it back to the live board (e.g. one archived before today's
        "stay visible until the day is over" rule existed). Delete removes
        it permanently - useful for cleaning up a junk entry, like one that
        got force-archived under the wrong tournament or round name.
      </div>
      {archiveGroups.length === 0 && <div className="subline">Nothing archived yet.</div>}
      <div className="desktop-grid">
      {Object.entries(
        archiveGroups.reduce((acc: Record<string, typeof archiveGroups>, g) => {
          (acc[g.t] = acc[g.t] || []).push(g);
          return acc;
        }, {})
      ).map(([tourn, rounds]) => {
        const isOpen = expandedArchiveTourn === tourn;
        const totalWins = rounds.reduce((s, r) => s + r.wins, 0);
        const totalLosses = rounds.reduce((s, r) => s + r.losses, 0);
        return (
          <div key={tourn} style={{ marginBottom: 10 }}>
            <div
              className="card"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
              onClick={() => setExpandedArchiveTourn(isOpen ? null : tourn)}
            >
              <div className="player" style={{ fontSize: 14 }}>{tourn}</div>
              <div className="subline" style={{ margin: 0 }}>
                {rounds.length} round{rounds.length === 1 ? "" : "s"} · {totalWins}W-{totalLosses}L · {isOpen ? "▲" : "▼"}
              </div>
            </div>
            {isOpen && (
              <div style={{ marginTop: 8, paddingLeft: 12 }}>
                {rounds.map((g) => {
                  const key = `${g.t}|||${g.r}`;
                  const editValue = dateFixEdits[key] ?? g.currentDate;
                  return (
                    <div key={key} className="card" style={{ marginBottom: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                        <div>
                          <div className="player" style={{ fontSize: 14 }}>{g.t} · {g.r}</div>
                          <div className="subline" style={{ marginTop: 2 }}>
                            {g.wins}W-{g.losses}L · {g.total} bet{g.total === 1 ? "" : "s"}
                            {g.currentDate ? ` · dated ${g.currentDate}` : " · no date set"}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                          <button className="add-btn-inline" onClick={() => restoreArchiveGroup(g.t, g.r)}>
                            Restore to board
                          </button>
                          <button className="resume-btn" onClick={() => deleteArchiveGroup(g.t, g.r)} style={{ color: "var(--clay)", borderColor: "rgba(192,106,76,0.4)" }}>
                            Delete from recap
                          </button>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <input
                          type="date"
                          value={editValue}
                          onChange={(e) => setDateFixEdits((prev) => ({ ...prev, [key]: e.target.value }))}
                          style={{
                            background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                            color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
                            padding: "6px 8px", borderRadius: 3,
                          }}
                        />
                        <button className="recap-btn" onClick={() => fixArchiveGroupDate(g.t, g.r, editValue)}>
                          Fix date
                        </button>
                      </div>
                      <ArchivedRoundBets bets={archive.filter((b) => b.t === g.t && b.r === g.r)} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      </div>
      </>
      )}

      {tab === "tournaments" && (
      <>
      <h1 style={{ marginBottom: 4 }}>Add a tournament</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Tournaments stay listed here permanently once added, even after all
        their bets archive to the recap - so you can set next week's mapping
        ahead of time, or fix an old tournament's dates whenever.
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 24 }}>
        <input
          placeholder="e.g. ISCO Championship"
          value={newTournName}
          onChange={(e) => setNewTournName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addTournament()}
          style={{
            flex: 1, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
            color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
            padding: "8px 10px", borderRadius: 3,
          }}
        />
        <button className="add-btn-inline" onClick={addTournament}>Add</button>
      </div>

      <div style={{ padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 4, marginBottom: 24 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Rename a tournament</div>
        <div className="subline" style={{ marginBottom: 8 }}>
          For when the tournament itself changes name mid-season (sponsorship
          swap, venue rebrand, etc.) - e.g. "Good Good Championship" becoming
          "Austin Championship". Renames it everywhere: every bet, archived
          bet, and parlay leg, plus its saved config in the Tournaments tab
          (pgaId, dates, course facts, DP World Tour ids - all of it moves
          over to the new name).
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            value={tournRenameFrom}
            onChange={(e) => setTournRenameFrom(e.target.value)}
            style={{ minWidth: 220 }}
          >
            <option value="">Select tournament...</option>
            {tournaments.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <span className="subline">→</span>
          <input
            type="text"
            placeholder="New tournament name"
            value={tournRenameTo}
            onChange={(e) => setTournRenameTo(e.target.value)}
            style={{ minWidth: 220 }}
          />
          <button className="add-btn-inline" onClick={renameTournament} disabled={!tournRenameFrom || !tournRenameTo.trim()}>
            Rename
          </button>
        </div>
        {tournRenameMsg && <div className="subline" style={{ marginTop: 6 }}>{tournRenameMsg}</div>}
      </div>

      <h1 style={{ marginBottom: 4 }}>Bulk-restore mapping</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Paste {`{"Tournament Name": {"venue": "...", "roundPar": 72, ...}, ...}`} to
        set several tournaments' fields at once instead of clicking through
        the form per tournament. Only the fields you include are touched -
        anything already set on a field you don't mention (cutLine, a dpwt
        sub-object, etc.) is left alone, so this is always safe to re-run.
        Still requires Save Mapping below to actually persist.
      </div>
      <textarea
        placeholder='{"Example Championship": {"venue": "Example Club", "location": "Example, ST", "startDate": "2026-01-01", "endDate": "2026-01-04", "dateRange": "January 1-4, 2026", "latitude": 0, "longitude": 0, "roundPar": 72, "dataSource": "pgatour", "courseType": "parkland"}}'
        value={importMappingText}
        onChange={(e) => setImportMappingText(e.target.value)}
        rows={8}
        style={{
          width: "100%", marginBottom: 8, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 12,
          padding: "8px 10px", borderRadius: 3, resize: "vertical",
        }}
      />
      <div style={{ marginBottom: 24 }}>
        <button className="add-btn-inline" onClick={importMappingJson}>Merge into mapping</button>
        {importMappingMsg && <div className="subline" style={{ marginTop: 8 }}>{importMappingMsg}</div>}
      </div>

      <h1 style={{ marginBottom: 4 }}>Auto-sync setup</h1>
      <div className="subline" style={{ marginBottom: 8 }}>
        One number per tournament. Open the tournament's leaderboard on pgatour.com
        and copy the "Rxxxxxxx" segment from the URL - for example
        pgatour.com/tournaments/2026/isco-championship/<b>R2026518</b>/leaderboard.
      </div>
      <div style={{ marginBottom: 20 }}>
        <button className="add-btn-inline" onClick={autoFillCourseTypes}>
          Auto-fill course types from Course Facts
        </button>
        <span className="subline" style={{ display: "block", marginTop: 4 }}>
          Sets each tournament's course type below from its CourseFactsPanel data
          (parkland/links/desert), for the Analysis page filter. Only fills
          tournaments that don't already have one set - safe to re-run anytime
          more course facts get added.
        </span>
      </div>

      <div className="desktop-grid">
      {tournamentRows.map(({ name: tourn, header }) => {
        const tm = mapping.tournaments[tourn];
        const isSuspended = !!tm?.suspendedType && tm.suspendedType !== "none";
        function updateTourn(patch: Partial<{
          pgaId: string; suspendedType: string; suspendedUntil: string; dateRange: string;
          venue: string; location: string; latitude: number; longitude: number;
          startDate: string; endDate: string; notes: string; upcoming: boolean; roundPar: number;
          front9Par: number; back9Par: number; dataSource: string; cutLine: number;
          courseType: string; altCourse: Mapping["tournaments"][string]["altCourse"];
        }>) {
          setMapping((m) => ({
            ...m,
            tournaments: {
              ...m.tournaments,
              [tourn]: { ...m.tournaments[tourn], pgaId: m.tournaments[tourn]?.pgaId || "", ...patch } as any,
            },
          }));
        }
        const isExpanded = expandedTournaments.has(tourn);
        function toggleExpanded() {
          setExpandedTournaments((prev) => {
            const next = new Set(prev);
            if (next.has(tourn)) next.delete(tourn);
            else next.add(tourn);
            return next;
          });
        }
        return (
          <Fragment key={tourn}>
          {header && (
            <div style={{ gridColumn: "1 / -1", margin: "10px 0 2px", paddingBottom: 4, borderBottom: "1px solid var(--line)",
              fontFamily: "'Oswald',sans-serif", fontSize: 14, letterSpacing: 1.5, textTransform: "uppercase", color: "var(--gold)" }}>
              {header}
            </div>
          )}
          <div className="card" style={{ marginBottom: 14 }}>
            <div
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}
              onClick={toggleExpanded}
            >
              <div style={{ minWidth: 0 }}>
                <div className="player">{tourn}</div>
                <div className="subline" style={{ margin: 0 }}>
                  {[tm?.pgaId || "no PGA ID set", isSuspended ? "suspended" : null, isShownUpcoming(tm, nowInCentral().dateStr) ? "shown as upcoming" : null].filter(Boolean).join(" · ")}
                  {" "}{isExpanded ? "▾" : "▸"}
                </div>
              </div>
              <button
                className="resume-btn"
                onClick={(e) => { e.stopPropagation(); removeTournament(tourn); }}
                style={{ fontSize: 9, flexShrink: 0 }}
              >
                Remove
              </button>
            </div>
            {isExpanded && (
            <>
            <input
              placeholder="e.g. R2026518"
              value={tm?.pgaId || ""}
              onChange={(e) => updateTourn({ pgaId: e.target.value })}
              style={{
                width: "100%", marginTop: 12, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                padding: "8px 10px", borderRadius: 3,
              }}
            />
            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Live data source
              <select
                value={tm?.dataSource || "pgatour"}
                onChange={(e) => updateTourn({ dataSource: e.target.value })}
                style={{
                  display: "block", width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)",
                  border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
                  fontSize: 13, padding: "8px 10px", borderRadius: 3,
                }}
              >
                <option value="pgatour">PGA Tour (default)</option>
                <option value="theopen">theopen.com (Open Championship fallback)</option>
                <option value="dpwt">DP World Tour</option>
              </select>
              <span className="subline" style={{ display: "block", marginTop: 4 }}>
                Only switch this if PGA Tour's feed comes back empty for a tournament. On theopen.com, GIR bets won't auto-grade (check /api/debug-open first). On DP World Tour, nothing auto-grades right now - their scorecard endpoint is blocked by Akamai bot protection (confirmed via curl, not fixable with more headers), so grade every bet type by hand with the WIN/LOSS buttons.
              </span>
            </label>

            {tm?.dataSource === "dpwt" && (
              <div style={{ marginTop: 12, padding: 10, border: "1px solid var(--line)", borderRadius: 4 }}>
                <div className="subline" style={{ marginBottom: 6 }}>DP World Tour roster setup</div>
                <div className="subline" style={{ marginBottom: 8, color: "var(--cream-dim)" }}>
                  Not currently used for live grading - their scorecard endpoint is blocked by Akamai
                  bot protection (confirmed via curl). Kept here in case a workaround turns up later;
                  for now every bet type on this tour is graded by hand.
                </div>
                <label style={{ display: "block", fontSize: 12 }}>
                  Event ID (from the Scorecard endpoint URL, e.g. "2026131")
                  <input
                    type="text"
                    placeholder="e.g. 2026131"
                    defaultValue={tm?.dpwt?.eventId || ""}
                    onBlur={(e) => updateDpwtEventId(tourn, e.target.value.trim())}
                    style={{
                      display: "block", width: "100%", marginTop: 4, background: "rgba(0,0,0,0.25)",
                      border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
                      fontSize: 13, padding: "6px 8px", borderRadius: 3,
                    }}
                  />
                </label>
                <label style={{ display: "block", fontSize: 12, marginTop: 10 }}>
                  Paste a getGolfTournamentGroupScores capture (DevTools Response tab, raw JSON)
                  <textarea
                    value={dpwtPasteDrafts[tourn] || ""}
                    onChange={(e) => setDpwtPasteDrafts((prev) => ({ ...prev, [tourn]: e.target.value }))}
                    placeholder='{"data":{"getGolfTournamentGroupScores":[...]}}'
                    rows={4}
                    style={{
                      display: "block", width: "100%", marginTop: 4, background: "rgba(0,0,0,0.25)",
                      border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
                      fontSize: 11, padding: "6px 8px", borderRadius: 3,
                    }}
                  />
                </label>
                <button className="add-btn-inline" style={{ marginTop: 6 }} onClick={() => parseDpwtCapture(tourn)}>
                  Parse & add to roster
                </button>
                <div className="subline" style={{ marginTop: 8 }}>
                  {tm?.dpwt?.players && Object.keys(tm.dpwt.players).length > 0
                    ? `${Object.keys(tm.dpwt.players).length} player(s) in roster: ${Object.keys(tm.dpwt.players).join(", ")}`
                    : "No players seeded yet."}
                  {tm?.dpwt?.holePars?.length === 18 && ` · Hole pars: ${tm.dpwt.holePars.join(",")}`}
                </div>

                <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                  <label style={{ display: "block", fontSize: 12 }}>
                    Paste tee times (select the table on the DP World Tour tee-times page and copy it)
                    <textarea
                      value={dpwtTeeTimeDrafts[tourn] || ""}
                      onChange={(e) => setDpwtTeeTimeDrafts((prev) => ({ ...prev, [tourn]: e.target.value }))}
                      placeholder={"02:50  1  17  GUILLAMOUNDEGUY, Oihan  WIESBERGER, Bernd  AYORA, Angel\n03:30  1  21  LINDELL, Oliver  ..."}
                      rows={4}
                      style={{
                        display: "block", width: "100%", marginTop: 4, background: "rgba(0,0,0,0.25)",
                        border: "1px solid var(--line)", color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace",
                        fontSize: 11, padding: "6px 8px", borderRadius: 3,
                      }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 12, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={!!dpwtTeeTimeOverwrite[tourn]}
                      onChange={(e) => setDpwtTeeTimeOverwrite((prev) => ({ ...prev, [tourn]: e.target.checked }))}
                    />
                    Overwrite times already set (use this to correct a bad paste, not routine re-pasting)
                  </label>
                  <button className="add-btn-inline" style={{ marginTop: 6 }} onClick={() => applyDpwtTeeTimes(tourn)}>
                    Parse & apply times
                  </button>
                  <span className="subline" style={{ display: "block", marginTop: 4 }}>
                    {dpwtTeeTimeOverwrite[tourn]
                      ? "Overwrite mode: will replace times on every matched bet, even ones already set."
                      : "Only fills bets that don't already have a time set - safe to paste again each round."}
                    {" "}Heads up: this reformats DP World Tour's own 24-hour local display into a
                    12-hour label but does not convert timezones - the time shown is still local to
                    the tournament, not Central. For automatic Central-time tee times, see below instead.
                  </span>
                </div>

                <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
                  <div className="subline">
                    Regular bets on this tour auto-fill their tee time from DataGolf's own live data,
                    already converted to Central time - no paste needed for that. If a bet is showing
                    a wrong time (stuck from before a revision, or from the paste tool above), clear it
                    here and it'll pick up the correct converted time on the next sync pass.
                  </div>
                  <button className="add-btn-inline" style={{ marginTop: 6 }} onClick={() => clearDpwtTeeTimes(tourn)}>
                    Clear tee times (re-fill from DataGolf)
                  </button>
                </div>
              </div>
            )}
            <div style={{ marginTop: 10 }}>
              {tm?.leaderboardLiveUntil && new Date(tm.leaderboardLiveUntil) > new Date() ? (
                <span className="subline" style={{ display: "block" }}>
                  Leaderboard forced live until {new Date(tm.leaderboardLiveUntil).toLocaleString()}.
                </span>
              ) : (
                <button
                  className="add-btn-inline"
                  onClick={() => forceLeaderboardLive(tourn)}
                >
                  Force leaderboard live (24h)
                </button>
              )}
              <span className="subline" style={{ display: "block", marginTop: 4 }}>
                Normally the live leaderboard swaps in for course history on its own once a
                regular bet for this tournament goes live. Use this if that hasn't caught up yet.
              </span>
            </div>
            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Dates (for the recap page, e.g. "July 9-12, 2026")
              <input
                placeholder="July 9-12, 2026"
                value={tm?.dateRange || ""}
                onChange={(e) => updateTourn({ dateRange: e.target.value })}
                style={{
                  width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                  color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                  padding: "8px 10px", borderRadius: 3,
                }}
              />
            </label>
            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Round par (needed to convert score bets - e.g. "Under 68.5" needs
              to know par is 70 to become "-2 or better")
              <input
                placeholder="70"
                value={tm?.roundPar ?? ""}
                onChange={(e) => updateTourn({ roundPar: parseInt(e.target.value, 10) || undefined })}
                style={{
                  width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                  color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                  padding: "8px 10px", borderRadius: 3,
                }}
              />
            </label>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <label style={{ flex: 1, fontSize: 12 }}>
                Front 9 par (holes 1-9 only - for "Front 9 Score" bets)
                <input
                  placeholder="e.g. 34"
                  value={tm?.front9Par ?? ""}
                  onChange={(e) => updateTourn({ front9Par: parseInt(e.target.value, 10) || undefined })}
                  style={{
                    width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                    color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                    padding: "8px 10px", borderRadius: 3,
                  }}
                />
              </label>
              <label style={{ flex: 1, fontSize: 12 }}>
                Back 9 par (holes 10-18 only - for "Back 9 Score" bets)
                <input
                  placeholder="e.g. 36"
                  value={tm?.back9Par ?? ""}
                  onChange={(e) => updateTourn({ back9Par: parseInt(e.target.value, 10) || undefined })}
                  style={{
                    width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                    color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                    padding: "8px 10px", borderRadius: 3,
                  }}
                />
              </label>
            </div>

            <div style={{ marginTop: 14, padding: 10, border: "1px solid var(--line)", borderRadius: 4 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={!!tm?.altCourse}
                  onChange={(e) => {
                    if (e.target.checked) {
                      updateTourn({ altCourse: { rounds: [], players: [] } });
                    } else {
                      updateTourn({ altCourse: undefined });
                    }
                  }}
                />
                Field splits across two courses for some rounds (e.g. RSM Classic's
                Seaside/Plantation rotation) - set this up instead of changing the
                round par above
              </label>
              {tm?.altCourse && (
                <div style={{ marginTop: 10 }}>
                  <div className="subline" style={{ marginBottom: 8, lineHeight: 1.4 }}>
                    The round par fields above stay the course most of the field plays
                    (e.g. Seaside, once the field is down to one course). Fill in the
                    OTHER course's par below, which rounds it applies to, and which
                    players are on it - score bets for those players, in those rounds,
                    convert using this instead. Everyone else, and every other round,
                    still uses the par above.
                  </div>
                  <label style={{ display: "block", fontSize: 12 }}>
                    Alt course round par
                    <input
                      placeholder="e.g. 72"
                      value={tm.altCourse.roundPar ?? ""}
                      onChange={(e) => updateTourn({
                        altCourse: { ...tm.altCourse!, roundPar: parseInt(e.target.value, 10) || undefined },
                      })}
                      style={{
                        width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                        color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                        padding: "8px 10px", borderRadius: 3,
                      }}
                    />
                  </label>
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <label style={{ flex: 1, fontSize: 12 }}>
                      Alt course front 9 par
                      <input
                        placeholder="e.g. 36"
                        value={tm.altCourse.front9Par ?? ""}
                        onChange={(e) => updateTourn({
                          altCourse: { ...tm.altCourse!, front9Par: parseInt(e.target.value, 10) || undefined },
                        })}
                        style={{
                          width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                          padding: "8px 10px", borderRadius: 3,
                        }}
                      />
                    </label>
                    <label style={{ flex: 1, fontSize: 12 }}>
                      Alt course back 9 par
                      <input
                        placeholder="e.g. 36"
                        value={tm.altCourse.back9Par ?? ""}
                        onChange={(e) => updateTourn({
                          altCourse: { ...tm.altCourse!, back9Par: parseInt(e.target.value, 10) || undefined },
                        })}
                        style={{
                          width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                          padding: "8px 10px", borderRadius: 3,
                        }}
                      />
                    </label>
                  </div>
                  <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
                    Rounds this applies to (comma-separated, e.g. "Round 1, Round 2")
                    <input
                      type="text"
                      placeholder="Round 1, Round 2"
                      value={coordDrafts[`${tourn}:altRounds`] ?? tm.altCourse.rounds.join(", ")}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCoordDrafts((prev) => ({ ...prev, [`${tourn}:altRounds`]: v }));
                        const rounds = v.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
                        updateTourn({ altCourse: { ...tm.altCourse!, rounds } });
                      }}
                      style={{
                        width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                        color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                        padding: "8px 10px", borderRadius: 3,
                      }}
                    />
                  </label>
                  <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
                    Players on the alt course for those rounds (one per line, exact
                    names as they'll be typed in bets)
                    <textarea
                      placeholder={"Player One\nPlayer Two"}
                      value={coordDrafts[`${tourn}:altPlayers`] ?? tm.altCourse.players.join("\n")}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCoordDrafts((prev) => ({ ...prev, [`${tourn}:altPlayers`]: v }));
                        const players = v.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
                        updateTourn({ altCourse: { ...tm.altCourse!, players } });
                      }}
                      rows={4}
                      style={{
                        width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                        color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                        padding: "8px 10px", borderRadius: 3, resize: "vertical",
                      }}
                    />
                  </label>
                </div>
              )}
            </div>

            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Cut line (score-to-par, e.g. 2 for "+2") - for TedBeans' personal
              "Make Cut" plays. Leave blank until the real cut is announced;
              nothing grades until it's set.
              <input
                type="text"
                placeholder="e.g. 2"
                value={coordDrafts[`${tourn}:cutLine`] ?? (tm?.cutLine ?? "")}
                onChange={(e) => {
                  const v = e.target.value;
                  setCoordDrafts((prev) => ({ ...prev, [`${tourn}:cutLine`]: v }));
                  if (v === "" || v === "-") { updateTourn({ cutLine: undefined as any }); return; }
                  const n = parseInt(v, 10);
                  if (!isNaN(n)) updateTourn({ cutLine: n });
                }}
                style={{
                  width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                  color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                  padding: "8px 10px", borderRadius: 3,
                }}
              />
            </label>

            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Course type (for Analysis page filtering)
              <select
                value={tm?.courseType || ""}
                onChange={(e) => updateTourn({ courseType: (e.target.value || undefined) as any })}
                style={{
                  display: "block", width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                  color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                  padding: "8px 10px", borderRadius: 3,
                }}
              >
                <option value="">Not set</option>
                <option value="parkland">Parkland</option>
                <option value="links">Links</option>
                <option value="desert">Desert</option>
                <option value="other">Other</option>
              </select>
            </label>

            <div style={{ borderTop: "1px solid var(--line)", marginTop: 14, paddingTop: 14 }}>
              <div className="subline" style={{ marginBottom: 8 }}>For the "upcoming this week" widget on the live board</div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 4, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={isShownUpcoming(tm, nowInCentral().dateStr)}
                  onChange={(e) => updateTourn({ upcoming: e.target.checked })}
                />
                Show on live board as upcoming this week
              </label>
              <div className="subline" style={{ marginBottom: 10, textTransform: "none", letterSpacing: 0 }}>
                {tm?.upcoming === undefined
                  ? (tm?.startDate
                      ? "Automatic: turns on 6 days before the start date and off after the end date."
                      : "Automatic needs a start date below - set one, or tick this manually.")
                  : `Manually ${tm.upcoming ? "forced on (until the end date passes)" : "forced off"}. `}
                {tm?.upcoming !== undefined && (
                  <button type="button" className="recap-btn" style={{ fontSize: 9, padding: "3px 8px", marginLeft: 6 }}
                    onClick={() => updateTourn({ upcoming: undefined })}>
                    Back to automatic
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <label style={{ flex: 1, fontSize: 12 }}>
                  Venue
                  <input
                    placeholder="Royal Birkdale Golf Club"
                    value={tm?.venue || ""}
                    onChange={(e) => updateTourn({ venue: e.target.value })}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
                <label style={{ flex: 1, fontSize: 12 }}>
                  Location
                  <input
                    placeholder="Southport, England"
                    value={tm?.location || ""}
                    onChange={(e) => updateTourn({ location: e.target.value })}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <label style={{ flex: 1, fontSize: 12 }}>
                  Latitude
                  <input
                    type="text"
                    placeholder="42.3986"
                    value={coordDrafts[`${tourn}:lat`] ?? (tm?.latitude ?? "")}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCoordDrafts((prev) => ({ ...prev, [`${tourn}:lat`]: v }));
                      if (v === "" || v === "-") { updateTourn({ latitude: undefined }); return; }
                      const n = parseFloat(v);
                      if (!isNaN(n)) updateTourn({ latitude: n });
                    }}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
                <label style={{ flex: 1, fontSize: 12 }}>
                  Longitude
                  <input
                    type="text"
                    placeholder="-83.0910"
                    value={coordDrafts[`${tourn}:lng`] ?? (tm?.longitude ?? "")}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCoordDrafts((prev) => ({ ...prev, [`${tourn}:lng`]: v }));
                      if (v === "" || v === "-") { updateTourn({ longitude: undefined }); return; }
                      const n = parseFloat(v);
                      if (!isNaN(n)) updateTourn({ longitude: n });
                    }}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <label style={{ flex: 1, fontSize: 12 }}>
                  Start date
                  <input
                    type="date"
                    value={tm?.startDate || ""}
                    onChange={(e) => updateTourn({ startDate: e.target.value })}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
                <label style={{ flex: 1, fontSize: 12 }}>
                  End date
                  <input
                    type="date"
                    value={tm?.endDate || ""}
                    onChange={(e) => updateTourn({ endDate: e.target.value })}
                    style={{
                      width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                      color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                      padding: "8px 10px", borderRadius: 3,
                    }}
                  />
                </label>
              </div>
              <label style={{ display: "block", fontSize: 12 }}>
                Notes (purse, defending champ, field strength, etc.)
                <textarea
                  placeholder="Defending champion: ... · Purse: $... · Field: ..."
                  value={tm?.notes || ""}
                  onChange={(e) => updateTourn({ notes: e.target.value })}
                  style={{
                    width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                    color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                    padding: "8px 10px", borderRadius: 3, minHeight: 60, resize: "vertical",
                  }}
                />
              </label>
            </div>
            <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
              Play suspended?
              <select
                value={tm?.suspendedType || "none"}
                onChange={(e) => updateTourn({ suspendedType: e.target.value })}
                style={{
                  width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                  color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                  padding: "8px 10px", borderRadius: 3,
                }}
              >
                <option value="none">Not suspended</option>
                <option value="fog">Fog</option>
                <option value="storm">Storms</option>
                <option value="dark">Darkness</option>
              </select>
            </label>
            {isSuspended && (
              <label style={{ display: "block", marginTop: 10, fontSize: 12 }}>
                Auto-resume at (Central time)
                <input
                  type="datetime-local"
                  value={tm?.suspendedUntil || ""}
                  onChange={(e) => updateTourn({ suspendedUntil: e.target.value })}
                  style={{
                    width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                    color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                    padding: "8px 10px", borderRadius: 3,
                  }}
                />
                <div className="subline" style={{ marginTop: 4, textTransform: "none", letterSpacing: 0 }}>
                  Leave blank to lift it manually instead.
                </div>
              </label>
            )}
            </>
            )}
          </div>
          </Fragment>
        );
      })}
      </div>

      <button className="add-btn-inline" onClick={saveMapping} style={{ width: "100%", padding: 10 }}>
        Save mapping
      </button>
      {saveMsg && <div className="subline" style={{ marginTop: 8 }}>{saveMsg}</div>}

      <div className="subline" style={{ marginTop: 24, marginBottom: 40 }}>
        Auto-fills round score, GIR, birdies, and bogeys for every bet on the
        board, matched to players by name. Edit any stat by hand and it locks
        that bet out of auto-sync until you hit "Resume auto" on it.
      </div>
      </>
      )}

      {tab === "parlays" && (
      <>
      <h1 style={{ marginBottom: 4 }}>Unit size</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Used to convert a dollar wager into units for parlays.
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 24 }}>
        <span style={{ fontSize: 13, color: "var(--cream-dim)" }}>$</span>
        <input
          type="number"
          value={settings.unitSizeDollars}
          onChange={(e) => setSettings({ unitSizeDollars: parseFloat(e.target.value) || 0 })}
          style={{
            width: 100, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
            color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
            padding: "8px 10px", borderRadius: 3,
          }}
        />
        <span style={{ fontSize: 13, color: "var(--cream-dim)" }}>per unit</span>
        <button className="add-btn-inline" onClick={saveSettings}>Save</button>
        {settingsMsg && <span className="subline" style={{ marginLeft: 4 }}>{settingsMsg}</span>}
      </div>

      <h1 style={{ marginBottom: 4 }}>Build a parlay</h1>
      <div className="subline" style={{ marginBottom: 12 }}>
        Check off the legs (works for live or already-resolved bets), then
        fill in the slip's odds and wager. Status tracks itself from the
        legs you pick - it doesn't fetch anything on its own. Parlays are
        tracked completely separately from your straight-bet units.
      </div>

      {pickableBets.length === 0 && <div className="subline">No bets loaded yet to build a parlay from.</div>}

      {(() => {
        const groupEntries = Object.entries(
          pickableBets.reduce((acc: Record<string, Bet[]>, b) => {
            const key = `${b.t} · ${b.r}`;
            (acc[key] = acc[key] || []).push(b);
            return acc;
          }, {})
        ).map(([group, groupBets]) => {
          const allDecided = groupBets.every((b) => b.status === "hit" || b.status === "miss");
          const latestDate = groupBets.reduce((max, b) => (b.loadedDate && b.loadedDate > max ? b.loadedDate : max), "");
          return { group, groupBets, allDecided, latestDate };
        });
        groupEntries.sort((a, b) => {
          // Sort purely by most-recently-loaded, newest first — no more
          // "live groups float to top" since everything starts collapsed anyway.
          return b.latestDate.localeCompare(a.latestDate);
        });

        return (
          <>
            {groupEntries.map(({ group, groupBets }) => {
              const hasSelectedLeg = groupBets.some((b) => selectedLegIds.has(b.id));
              // All groups start collapsed. Override flips to open. Exception:
              // any group with a selected leg is always kept open so you can
              // see and uncheck your picks.
              const collapsed = hasSelectedLeg ? false : !builderGroupOverrides.has(group);
              return (
                <div key={group} className="card" style={{ marginBottom: 10 }}>
                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", marginBottom: collapsed ? 0 : 8 }}
                    onClick={() =>
                      setBuilderGroupOverrides((prev) => {
                        const next = new Set(prev);
                        if (next.has(group)) next.delete(group);
                        else next.add(group);
                        return next;
                      })
                    }
                  >
                    <div className="player" style={{ fontSize: 13 }}>{group}</div>
                    <span className="subline" style={{ margin: 0 }}>
                      {groupBets.length} leg{groupBets.length === 1 ? "" : "s"} {collapsed ? "▸" : "▾"}
                    </span>
                  </div>
                  {!collapsed && groupBets.map((b) => (
                    <label key={b.id} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, fontSize: 12, cursor: "pointer" }}>
                      <input type="checkbox" checked={selectedLegIds.has(b.id)} onChange={() => toggleLeg(b.id)} />
                      <span style={{ color: "var(--cream)" }}>{b.player}</span>
                      <span style={{ color: "var(--cream-dim)" }}>{b.bet}</span>
                      {b.personal && (
                        <span style={{ fontSize: 9, color: "var(--gold-bright)", border: "1px solid var(--gold-bright)", borderRadius: 3, padding: "1px 5px" }}>
                          TedBeans
                        </span>
                      )}
                      {b.r && b.r !== group.split(" · ")[1] && (
                        <span style={{ fontSize: 9, color: "var(--cream-dim)", border: "1px solid var(--line)", borderRadius: 3, padding: "1px 5px" }}>
                          {b.r}
                        </span>
                      )}
                      <span
                        className={`tsum ${b.status === "hit" ? "win" : b.status === "miss" ? "loss" : b.status === "live" ? "live" : "tbd"}`}
                        style={{ marginLeft: "auto" }}
                      >
                        {b.status === "hit" ? "WIN" : b.status === "miss" ? "LOSS" : b.status === "live" ? "LIVE" : "TBD"}
                      </span>
                    </label>
                  ))}
                </div>
              );
            })}
          </>
        );
      })()}

      <div className="card" style={{ marginTop: 16, marginBottom: 16 }}>
        <div className="player" style={{ fontSize: 13, marginBottom: 8 }}>
          {selectedLegIds.size} leg{selectedLegIds.size === 1 ? "" : "s"} selected
        </div>
        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Label (optional)
          <input
            placeholder={`e.g. ${selectedLegIds.size || "N"} Pick Parlay`}
            value={parlayLabel}
            onChange={(e) => setParlayLabel(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>
        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Odds (e.g. +950)
          <input
            placeholder="+950"
            value={parlayOdds}
            onChange={(e) => setParlayOdds(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>
        <label style={{ display: "block", marginBottom: 10, fontSize: 12 }}>
          Wager ($)
          <input
            type="number"
            placeholder="25"
            value={parlayWagerDollars}
            onChange={(e) => setParlayWagerDollars(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
          {parlayWagerDollars && !isNaN(parseFloat(parlayWagerDollars)) && (
            <div className="subline" style={{ marginTop: 4, textTransform: "none", letterSpacing: 0 }}>
              = {Math.round((parseFloat(parlayWagerDollars) / (settings.unitSizeDollars || 50)) * 100) / 100}u
            </div>
          )}
        </label>
        <label style={{ display: "block", marginBottom: 12, fontSize: 12 }}>
          Date
          <input
            type="date"
            value={parlayDate}
            onChange={(e) => setParlayDate(e.target.value)}
            style={{
              width: "100%", marginTop: 6, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
              color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
              padding: "8px 10px", borderRadius: 3,
            }}
          />
        </label>
        <button className="add-btn-inline" onClick={submitParlay} style={{ width: "100%", padding: 10 }}>
          Add parlay
        </button>
        {parlayMsg && <div className="subline" style={{ marginTop: 8 }}>{parlayMsg}</div>}
      </div>

      {(liveParlays.length > 0 || parlayArchiveList.length > 0) && (
        <>
          <div className="round-label">All parlays (tap name or odds to edit)</div>
          <div className="desktop-grid">
          {[...liveParlays, ...parlayArchiveList].map((p) => {
            return (
            <div key={p.id} className="card" style={{ marginBottom: 8 }}>
              <div style={{ minWidth: 0 }}>
                {renamingId === p.id ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && saveRename(p.id)}
                      placeholder="Label"
                      style={{
                        width: "100%", background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                        color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                        padding: "8px 10px", borderRadius: 3,
                      }}
                    />
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        value={renameOdds}
                        onChange={(e) => setRenameOdds(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && saveRename(p.id)}
                        placeholder="Odds (e.g. +1486)"
                        style={{
                          flex: 1, minWidth: 0, background: "rgba(0,0,0,0.25)", border: "1px solid var(--line)",
                          color: "var(--cream)", fontFamily: "'JetBrains Mono',monospace", fontSize: 13,
                          padding: "8px 10px", borderRadius: 3,
                        }}
                      />
                      <button className="add-btn-inline" style={{ flexShrink: 0 }} onClick={() => saveRename(p.id)}>Save</button>
                    </div>
                  </div>
                ) : (
                  <div className="player" style={{ fontSize: 13, cursor: "pointer" }} onClick={() => startRename(p)}>
                    {p.label} · {p.oddsPrice} · {p.wagerUnits}u
                  </div>
                )}
                <div className="subline" style={{ marginTop: 4 }}>
                  {p.legs.length} legs · {p.loadedDate} · {p.status === "hit" ? "WIN" : p.status === "miss" ? "LOSS" : p.status === "push" ? "HALF WIN" : "open"}
                </div>
              </div>
              <div className="parlay-btn-row">
                <div className="parlay-status-btns">
                  <button className="sbtn live" onClick={() => reopenParlay(p)}>IN PROGRESS</button>
                  <button className="sbtn win" onClick={() => settleParlay(p, "hit")}>WIN</button>
                  <button className="sbtn tbd" onClick={() => settleParlay(p, "push")}>HALF WIN</button>
                  <button className="sbtn loss" onClick={() => settleParlay(p, "miss")}>LOSS</button>
                </div>
                <button className="resume-btn parlay-delete-btn" onClick={() => deleteParlay(p)}>DELETE</button>
              </div>
            </div>
            );
          })}
          </div>
        </>
      )}
      </>
      )}
    </main>
  );
}


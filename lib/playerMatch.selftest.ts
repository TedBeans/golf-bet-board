// Run: npx tsx lib/playerMatch.selftest.ts
// Every case below is a name pair seen in real data (Nedbank 2026-12-03 compare,
// Husqvarna British Masters, Yellamaraju incident) or a regression guard.
import assert from "node:assert/strict";
import { matchPlayerName } from "./playerMatch";

const P = (displayName: string, lastName: string) => ({ displayName, lastName });
const nedbank = [
  P("Manuel Elvira", "Elvira"), P("Ignacio Elvira Mijares", "Elvira Mijares"), P("Nathan Kimsey", "Kimsey"),
  P("Niklas Norgaard", "Norgaard Moller"), P("Jordan Smith", "Smith"), P("Angel Ayora", "Ayora Fanegas"),
  P("Jayden Schaper", "Schaper"), P("Calum Hill", "Hill"), P("Ben Griffin", "Griffin"), P("Matt Wallace", "Wallace"),
  P("Matthew Jordan", "Jordan"), P("Rasmus Hojgaard", "Hojgaard"), P("Nicolai Hojgaard", "Hojgaard"),
  P("Adrien Dumont De Chassart", "Dumont De Chassart"), P("Thomas Detry", "Detry"), P("Tom McKibbin", "McKibbin"),
  P("Sudarshan Yellamaraju", "Yellamaraju"), P("Justin Rose", "Rose"), P("Justin Thomas", "Thomas"),
];
const name = (betName: string) => matchPlayerName(betName, nedbank)?.displayName ?? null;

// --- the two real failures ---
assert.equal(name("Nacho Elvira"), "Ignacio Elvira Mijares", "nickname resolves to the right Elvira");
assert.equal(name("Manuel Elvira"), "Manuel Elvira");
assert.equal(name("Si Woo Kim"), null, "not in field -> no match, never Kimsey");
assert.equal(name("Tom Kim"), null);
assert.equal(name("Michael Kim"), null);
assert.equal(name("Chan Kim"), null);

// --- the loose matches that SHOULD still work ---
assert.equal(name("Niklas Nørgaard Møller"), "Niklas Norgaard", "accents + extra surname word");
assert.equal(name("Niklas Norgaard"), "Niklas Norgaard");
assert.equal(name("Jordan L. Smith"), "Jordan Smith", "middle initial");
assert.equal(name("Angel Ayora Fanegas"), "Angel Ayora");
assert.equal(name("Jayden Trey Schaper"), "Jayden Schaper", "extra given name");
assert.equal(name("Matthew Wallace"), "Matt Wallace", "first-name prefix");
assert.equal(name("Matt Jordan"), "Matthew Jordan");
assert.equal(name("Tom Detry"), "Thomas Detry", "nickname");
assert.equal(name("Adrien Dumont de Chassart"), "Adrien Dumont De Chassart");

// --- never guess between two players ---
assert.equal(name("R. Hojgaard"), "Rasmus Hojgaard", "initial disambiguates");
assert.equal(name("Hojgaard"), null, "two Hojgaards, one-word bet -> ambiguous");
assert.equal(name("Rose"), "Justin Rose", "unique surname, one-word bet");
assert.equal(name("Thomas"), "Justin Thomas", "surname only; Thomas Detry's surname is Detry");
assert.equal(name("Justin Smith"), null, "same first name, different surname, must not match Jordan Smith");
assert.equal(name("Zach Hill"), null);
assert.equal(name("Ben Hill"), null, "surname Hill + first name mismatch (Calum)");

// --- reversed word order ---
assert.equal(matchPlayerName("Kim Si Woo", [P("Si Woo Kim", "Kim")])?.displayName, "Si Woo Kim");

// --- suffixes / dots ---
assert.equal(matchPlayerName("Davis Love III", [P("Davis Love", "Love")])?.displayName, "Davis Love");
assert.equal(matchPlayerName("J.T. Poston", [P("JT Poston", "Poston")])?.displayName, "JT Poston", "J.T. vs JT (via surname + initial)");
assert.equal(name("Sudarshan Yellamaraju"), "Sudarshan Yellamaraju");
assert.equal(name("Ellamaraju"), null, "garbage never matches by substring");
console.log("playerMatch selftest: all assertions passed");

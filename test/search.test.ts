import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

new Function(readFileSync(new URL("../cloud/public/search.js", import.meta.url), "utf8"))();
const { rank } = (globalThis as any).HappifySearch;
const song = (title: string, artist: string, album = "Album", at = 5) => ({ title, artist, album, rank: at });
const catalog = [
  song("Formidable (Karaoke Version)", "Party Hits", "Karaoke", 0),
  song("Formidable", "Charles Aznavour", "Aznavour", 1),
  song("Formidable", "Stromae", "Racine carrée", 3),
  song("Formidable", "Stromae", "Racine carrée (Deluxe)", 4),
  song("Alors on danse", "Stromae", "Cheese", 2),
  song("Déjà Vu", "Beyoncé", "B'Day", 2),
];
const first = (q: string) => `${rank(q, catalog)[0].artist} - ${rank(q, catalog)[0].title}`;

test("finds the song despite typos, accents and word order", () => {
  assert.equal(first("stromae formidable"), "Stromae - Formidable");
  assert.equal(first("formidable stomae"), "Stromae - Formidable");
  assert.equal(first("alors on dnase"), "Stromae - Alors on danse");
  assert.equal(first("deja vu beyonce"), "Beyoncé - Déjà Vu");
});

test("shows each song once and puts karaoke last unless asked", () => {
  const found = rank("formidable", catalog).map((s: any) => `${s.artist}|${s.title}`);
  assert.equal(found.filter((x: string) => x === "Stromae|Formidable").length, 1);
  assert.notEqual(found[0], "Party Hits|Formidable (Karaoke Version)");
  assert.equal(first("formidable karaoke"), "Party Hits - Formidable (Karaoke Version)");
});

test("never shows songs that have nothing to do with the search", () => {
  const pool = [
    song("The Scientist", "Coldplay"), song("Blinding Lights", "The Weeknd"), song("Lose Yourself", "Eminem"),
    song("Live and Let Die", "Wings"), song("Random Track", "Someone", "Love Songs"), song("Love Story", "Taylor Swift"),
  ];
  const titles = (q: string) => rank(q, pool).map((s: any) => s.title);
  assert.deepEqual(titles("xqzv blorp"), []);
  assert.deepEqual(titles("shape of you"), []); // only small words in common
  assert.deepEqual(titles("the weeknd"), ["Blinding Lights"]); // not every "The ..."
  assert.deepEqual(titles("love"), ["Love Story"]); // not "lose", "live" or an album name
});

test("understands joined words, short forms and longer searches", () => {
  const pool = [
    song("Thunderstruck", "AC/DC"), song("So What", "P!nk"), song("Empire State of Mind", "JAY-Z"),
    song("L'amour toujours", "Gigi D'Agostino"), song("Papaoutai", "Stromae"), song("Live and Let Die", "Wings"),
  ];
  for (const [typed, title] of [
    ["acdc", "Thunderstruck"], ["pink so what", "So What"], ["jayz empire", "Empire State of Mind"],
    ["amour toujours", "L'amour toujours"], ["papa outai", "Papaoutai"], ["stromae papaoutai official video", "Papaoutai"],
    ["stromae papaoutai 2013", "Papaoutai"], ["live and let die", "Live and Let Die"],
  ]) assert.equal(rank(typed, pool)[0]?.title, title, typed);
});

test("keeps the artist people mean when a misspelling is also a word", () => {
  const pool = [1, 2, 3, 4].map((n) => song("Weekend", `Band ${n}`, "Album", n)).concat(song("Starboy", "The Weeknd", "Starboy", 8));
  assert.ok(rank("the weekend", pool).some((s: any) => s.artist === "The Weeknd"));
});

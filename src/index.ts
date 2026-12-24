import { createInterface } from "node:readline/promises";
import { writeFile } from "node:fs/promises";
import { stdin, stdout, argv } from "node:process";
import { searchSongs, lookupSong, type Song } from "./search.ts";
import { buildLinks } from "./links.ts";
import { buildPage } from "./page.ts";
import { parseLink, searchTerms, isCountry } from "./paste.ts";
import { load, save, addSong, removeSong, fixLink, SERVICES } from "./playlist.ts";

import { sync, autoSync } from "./sync.ts";
import { liveTest } from "./livetest.ts";

const FILE = "songs.json";
const syncNow = async () => (await autoSync(FILE, "config.json")).forEach((line) => console.log(line));
const [command = "add", arg, service, value] = argv.slice(2);

const describe = (s: Song) => `${s.title} - ${s.artist} (${s.album})`;
const printLinks = (s: Song) => buildLinks(s).forEach(([name, url]) => console.log(`   ${name}: ${url}`));

async function add() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    let query = (await rl.question("Song title and artist, or a song link: ")).trim();
    const link = parseLink(query);
    if (!link && /^https?:\/\//i.test(query)) {
      return console.log("That link is not supported. Use a link to one song (not an album, playlist or short link).");
    }

    let songs: Song[] = [];
    if (link?.service === "apple") {
      const found = await lookupSong(link.id);
      // Keep the pasted link if it is for one of our two stores and the lookup had none.
      if (found && isCountry(link.country)) found.appleUrls[link.country] ??= link.url;
      songs = found ? [found] : [];
    } else if (link) {
      query = await searchTerms(link);
      console.log(`Found: ${query}`);
      if (link.service === "spotify") query = `${query} ${await rl.question("Artist (Enter to skip): ")}`.trim();
      songs = (await searchSongs(query)).map((s) => ({ ...s, fixes: { [link.service]: link.url } }));
    } else if (query) {
      songs = await searchSongs(query);
    }
    if (songs.length === 0) return console.log("No songs found.");

    songs.forEach((s, i) => console.log(`${i + 1}. ${describe(s)} [${Object.keys(s.appleUrls).join(", ")}]`));
    const song = songs[Number(await rl.question("Pick a number: ")) - 1];
    if (!song) return console.log("That number is not on the list.");

    const updated = addSong(await load(FILE), song, "");
    if (!updated) return console.log("That song is already in the playlist.");

    await save(FILE, updated);
    console.log("Added!");
    printLinks(song);
    await syncNow();
  } finally {
    rl.close();
  }
}

async function list() {
  const entries = await load(FILE);
  if (entries.length === 0) return console.log("The playlist is empty.");
  entries.forEach((e, i) => {
    console.log(`${i + 1}. ${describe(e)}`);
    printLinks(e);
  });
}

async function remove() {
  const updated = removeSong(await load(FILE), Number(arg));
  if (!updated) return console.log("Give a number from the list, e.g. npm run remove -- 2");
  await save(FILE, updated);
  console.log("Removed.");
  await syncNow();
}

async function fix() {
  const updated = value ? fixLink(await load(FILE), Number(arg), service, value) : null;
  if (!updated) {
    return console.log(`Use: npm run fix -- <number> <${SERVICES.join("|")}> <link|none|auto>`);
  }
  await save(FILE, updated);
  console.log("Updated.");
  printLinks(updated[Number(arg) - 1]);
  await syncNow();
}

async function page() {
  await writeFile("page.html", buildPage(await load(FILE)));
  console.log("Wrote page.html");
}

try {
  if (command === "sync") (await sync(FILE, "config.json")).forEach((line) => console.log(line));
  else if (command === "add") await add();
  else if (command === "list") await list();
  else if (command === "remove") await remove();
  else if (command === "fix") await fix();
  else if (command === "livetest") (await liveTest("config.json")).forEach((line) => console.log(line));
  else if (command === "page") await page();
  else console.log("Commands: add, list, remove, fix, page, sync, livetest");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { searchSongs } from "../src/search.ts";
import { addSong, removeSong, fixLink } from "../src/playlist.ts";
import { parseLink, searchTerms } from "../src/paste.ts";
import { createApp } from "../src/server.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { buildPage } from "../src/page.ts";
import { buildLinks } from "../src/links.ts";

const track = (trackId: number, country: string) => ({
  trackId, trackName: "Été", artistName: "A", trackViewUrl: `https://example.com/${country}/${trackId}`,
});

test("merges the Belgian and French results", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const country = new URL(url).searchParams.get("country")!;
    const ids = country === "BE" ? [1, 2] : [1, 3];
    return Response.json({ results: ids.map((id) => track(id, country)) });
  });
  const songs = await searchSongs("ete");
  assert.deepEqual(songs.map((s) => s.id), [1, 2, 3]);
  assert.deepEqual(Object.keys(songs[0].appleUrls), ["BE", "FR"]);
});

test("blocks duplicates and removes by position", () => {
  const song = { id: 1, title: "Été", artist: "A", album: "", appleUrls: {} };
  const list = addSong([], song, "Sam")!;
  assert.equal(addSong(list, { ...song, id: 2, title: "ete" }, "Lou"), null);
  assert.equal(removeSong(list, 5), null);
  assert.deepEqual(removeSong(list, 1), []);
});

test("reads pasted song links and rejects others", () => {
  assert.equal(parseLink("https://open.spotify.com/intl-fr/track/abc123?si=x")?.url, "https://open.spotify.com/track/abc123");
  assert.equal(parseLink("https://youtu.be/a-b_1?si=x")?.url, "https://music.youtube.com/watch?v=a-b_1");
  const apple = parseLink("https://music.apple.com/be/album/ete/10?i=42&l=fr");
  assert.ok(apple?.service === "apple" && apple.id === 42 && apple.country === "BE");
  assert.equal(parseLink("https://music.apple.com/be/album/ete/10"), null);
  assert.equal(parseLink("https://open.spotify.com/playlist/abc"), null);
  assert.equal(parseLink("ete"), null);
});

test("turns a YouTube link into search words", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ title: "Été (Official Video)", author_name: "A - Topic" }));
  assert.equal(await searchTerms({ service: "youtube", url: "https://music.youtube.com/watch?v=x" }), "Été A");
});

test("corrects, hides and restores a link", () => {
  const list = addSong([], { id: 1, title: "Été", artist: "A", album: "", appleUrls: {} }, "Sam")!;
  const spotify = (l: typeof list) => buildLinks(l[0]).find(([name]) => name.startsWith("Spotify"))![1];
  assert.equal(spotify(fixLink(list, 1, "spotify", "https://open.spotify.com/track/abc")!), "https://open.spotify.com/track/abc");
  const hidden = fixLink(list, 1, "spotify", "none")!;
  assert.equal(spotify(hidden), "not available");
  assert.match(spotify(fixLink(hidden, 1, "spotify", "auto")!), /search/);
  assert.equal(fixLink(list, 1, "youtube", "https://open.spotify.com/track/abc"), null);
  assert.equal(fixLink(list, 2, "spotify", "none"), null);
});

test("escapes song titles on the web page", () => {
  const list = addSong([], { id: 1, title: "<script>", artist: "A", album: "", appleUrls: {} }, "")!;
  const html = buildPage(list);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /open\.spotify\.com/);
});

test("website: search, add, remove, and refuse other sites", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "radio-"));
  const app = createApp(join(folder, "songs.json"), undefined, undefined, false);
  await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async () => Response.json({ results: [track(7, "BE")] }));
  const call = async (path: string, form?: Record<string, string>, headers?: Record<string, string>) => {
    const r = await realFetch(base + path, form ? { method: "POST", body: new URLSearchParams(form), headers } : {});
    return { status: r.status, html: await r.text() };
  };

  const suggested = JSON.parse((await call("/suggest?q=ete")).html);
  assert.equal(suggested[0].title, "Été");
  assert.match((await call("/search?q=ete")).html, /name="key" value="\d+"/);
  assert.equal((await call("/add", { key: "1" }, { origin: "https://evil.example" })).status, 403);
  assert.match((await call("/add", { key: "1", name: "Sam" })).html, /Added!/);
  assert.match((await call("/fix", { id: "7", service: "youtube", value: "none" })).html, /not available/);
  assert.match((await call("/remove", { id: "7" })).html, /playlist is empty/);
});

test("searches the US store when Belgium and France lack the song", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const country = new URL(url).searchParams.get("country");
    return Response.json({ results: country === "US" ? [{ ...track(9, "US"), trackName: "Rare" }] : [] });
  });
  const [song] = await searchSongs("rare");
  assert.equal(song.title, "Rare");
  assert.deepEqual(Object.keys(song.appleUrls), ["US"]);
});

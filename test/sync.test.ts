import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { playlistId, verifyPlaylist } from "../src/services.ts";
import { sync } from "../src/sync.ts";
import { loadConfig } from "../src/config.ts";

test("accepts only playlist links of the right service", () => {
  assert.equal(playlistId("spotify", "https://open.spotify.com/playlist/abc?si=1"), "abc");
  assert.equal(playlistId("youtube", "https://music.youtube.com/playlist?list=PL_1"), "PL_1");
  assert.equal(playlistId("spotify", "https://open.spotify.com/track/abc"), null);
  assert.equal(playlistId("youtube", "https://example.com/?list=PL1"), null);
});

test("refuses someone else's playlist", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ name: "X", owner: { id: "other" } }));
  await assert.rejects(verifyPlaylist("spotify", "t", "me", "https://open.spotify.com/playlist/abc"), /someone else/);
});

test("adds replaced and late songs in their place without moving the owner's", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const song = (id: number, track: string | null = `t${id}`) => ({
    id,
    title: `S${id}`,
    artist: "A",
    fixes: { spotify: track && `https://open.spotify.com/track/${track}` },
  });
  const save = (...list: object[]) => writeFile(songs, JSON.stringify(list));
  await writeFile(config, JSON.stringify({ spotify: { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" } } }));
  const remote = ["own"];
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a" });
    const body = init.body ? JSON.parse(init.body) : null;
    if (init.method === "POST") remote.splice(body.position ?? remote.length, 0, body.uris[0].split(":")[2]);
    if (init.method === "DELETE") remote.splice(remote.indexOf(body.items[0].uri.split(":")[2]), 1);
    return Response.json({ items: remote.map((id) => ({ item: { id } })), next: null });
  });
  const check = async (expected: string) => {
    await sync(songs, config);
    assert.equal(remote.join(" "), expected);
  };

  await save(song(1), song(2, null), song(3)); // song 2 not available yet
  await check("own t1 t3");
  await save(song(1), song(2), song(3)); // matched later
  await check("own t1 t2 t3");
  remote.splice(3, 0, "mine"); // the owner adds one by hand
  await save(song(1), song(2, "new2"), song(3));
  await check("own t1 new2 mine t3");
  remote.push("last");
  await save(song(1), song(2, "new2"), song(3, "new3"), song(4)); // replace the last, add one
  await check("own t1 new2 mine new3 last t4");
  await save(song(1, "new1"), song(2, "new2"), song(3, "new3"), song(4));
  await check("own new1 new2 mine new3 last t4");
});

test("adds to the end when YouTube refuses a position", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const song = (id: number) => ({ id, title: `S${id}`, artist: "A", fixes: { youtube: `https://music.youtube.com/watch?v=v${id}` } });
  await writeFile(songs, JSON.stringify([song(1), song(2)]));
  const account = { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" }, synced: { "2": { remoteId: "v2", added: true } } };
  await writeFile(config, JSON.stringify({ youtube: account }));
  const remote = ["v2"];
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (url.includes("/token")) return Response.json({ access_token: "a" });
    if (init.method === "POST") {
      const { snippet } = JSON.parse(init.body);
      if (snippet.position !== undefined) {
        return Response.json({ error: { message: "No.", errors: [{ message: "No.", reason: "manualSortRequired" }] } }, { status: 400 });
      }
      remote.push(snippet.resourceId.videoId);
    }
    return Response.json({ items: remote.map((videoId) => ({ contentDetails: { videoId } })) });
  });
  const report = await sync(songs, config);
  assert.deepEqual(remote, ["v2", "v1"]);
  assert.match(report[0], /ordering to Manual/);
  assert.equal(report[1], "YouTube: 1 added, 0 removed.");
});

test("sync adds once and removes only what it added", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const song = (id: number) => ({ id, title: `S${id}`, artist: "A", fixes: { spotify: `https://open.spotify.com/track/t${id}` } });
  await writeFile(songs, JSON.stringify([song(1), song(2)]));
  await writeFile(config, JSON.stringify({ spotify: { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" } } }));
  const remote = new Set(["t1"]); // t1 was there before the bot
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a" });
    const body = init.body ? JSON.parse(init.body) : null;
    if (init.method === "POST") remote.add(body.uris[0].split(":")[2]);
    if (init.method === "DELETE") remote.delete(body.items[0].uri.split(":")[2]);
    return Response.json({ items: [...remote].map((id) => ({ item: { id } })), next: null });
  });
  assert.deepEqual(await sync(songs, config), ["Spotify: 1 added, 0 removed."]);
  assert.deepEqual(await sync(songs, config), ["Spotify: 0 added, 0 removed."]);
  await writeFile(songs, "[]");
  assert.deepEqual(await sync(songs, config), ["Spotify: 0 added, 1 removed."]);
  assert.deepEqual([...remote], ["t1"]);
  assert.deepEqual((await loadConfig(config)).spotify?.synced, {});
});

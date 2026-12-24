import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importPlaylists } from "../src/import.ts";
import { autoSync } from "../src/sync.ts";
import { load } from "../src/playlist.ts";

test("imports both playlists once, merged, without writing to them", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const account = { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" } };
  await writeFile(config, JSON.stringify({ spotify: account, youtube: account }));
  const writes: string[] = [];
  const video = (videoId: string, title: string, videoOwnerChannelTitle: string) => ({ snippet: { title, videoOwnerChannelTitle, resourceId: { videoId } } });
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (url.includes("token")) return Response.json({ access_token: "a" });
    if (init.method !== "GET") writes.push(url);
    if (url.includes("spotify")) return Response.json({ items: [{ item: { id: "s1", name: "Noid", artists: [{ name: "Tyler, The Creator" }] } }], next: null });
    return Response.json({ items: [video("v1", "Noid", "Tyler, The Creator - Topic"), video("v2", "Stromae - Papaoutai (Official Video)", "StromaeVEVO")] });
  });
  await importPlaylists(songs, config);
  await importPlaylists(songs, config);
  await autoSync(songs, config);
  assert.deepEqual((await load(songs)).map((e) => e.title), ["Noid", "Papaoutai"]);
  assert.deepEqual(writes, []);
});

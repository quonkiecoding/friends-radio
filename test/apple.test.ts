import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applePage } from "../src/apple.ts";

test("lists the Spotify playlist with Apple Music links", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const synced = { "1": { remoteId: "s1", added: true } };
  await writeFile(songs, JSON.stringify([{ id: 1, title: "A", artist: "B", appleUrls: { FR: "https://music.apple.com/fr/x" } }]));
  await writeFile(config, JSON.stringify({ spotify: { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" }, synced } }));
  const item = (id: string, name: string) => ({ item: { id, name, artists: [{ name: "B" }] } });
  t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(url.includes("token") ? { access_token: "a" } : { items: [item("s1", "A"), item("s2", "C")], next: null }),
  );
  const html = await applePage(songs, config);
  assert.match(html, /music\.apple\.com\/fr\/x/);
  assert.match(html, /music\.apple\.com\/be\/search\?term=C%20B/);
});

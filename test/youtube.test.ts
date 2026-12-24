import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSecretFile } from "../src/setup.ts";
import { sync } from "../src/sync.ts";

test("reads Google's client secret file", () => {
  const redirect = "http://127.0.0.1:3000/callback/youtube";
  const keys = { client_id: "i", client_secret: "s" };
  assert.deepEqual(readSecretFile(JSON.stringify({ installed: keys }), redirect), { clientId: "i", clientSecret: "s" });
  assert.throws(() => readSecretFile(JSON.stringify({ web: keys }), redirect), /Desktop app/);
  assert.throws(() => readSecretFile("nope", redirect), /not a client secret file/);
  assert.throws(() => readSecretFile("{}", redirect), /No client ID/);
});

test("searches, adds to and removes from a YouTube playlist", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  t.after(() => rm(dir, { recursive: true }));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  await writeFile(songs, JSON.stringify([{ id: 1, title: "Alors on danse", artist: "Stromae" }]));
  await writeFile(config, JSON.stringify({ youtube: { clientId: "c", clientSecret: "s", refreshToken: "r", playlist: { id: "PL", name: "P" } } }));
  const remote = new Set<string>();
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (url.includes("/token")) return Response.json({ access_token: "a" });
    if (url.includes("/search?")) {
      return Response.json({ items: [{ id: { videoId: "v1" }, snippet: { title: "Stromae - Alors On Danse (Official Music Video)", channelTitle: "StromaeVEVO" } }] });
    }
    if (init.method === "POST") remote.add(JSON.parse(init.body).snippet.resourceId.videoId);
    if (init.method === "DELETE") remote.clear();
    return Response.json({ items: [...remote].map((videoId) => ({ id: "row", contentDetails: { videoId } })) });
  });
  assert.deepEqual(await sync(songs, config), ["YouTube: 1 added, 0 removed."]);
  await writeFile(songs, "[]");
  assert.deepEqual(await sync(songs, config), ["YouTube: 0 added, 1 removed."]);
  assert.equal(remote.size, 0);
});

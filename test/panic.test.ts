import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { load } from "../src/playlist.ts";

test("panic button waits, then empties both playlists once", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  const songs = join(dir, "songs.json");
  const config = join(dir, "config.json");
  const account = { clientId: "c", refreshToken: "r", playlist: { id: "p", name: "P" } };
  await writeFile(songs, JSON.stringify([{ id: 1, title: "S", artist: "A", appleUrls: {} }]));
  await writeFile(config, JSON.stringify({ spotify: account, youtube: account }));
  const app = createApp(songs, config, 50, false);
  await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
  t.after(async () => {
    app.close();
    await rm(dir, { recursive: true });
  });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const real = globalThis.fetch;
  const deleted: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith(base)) return real(url, init);
    if (url.includes("token")) return Response.json({ access_token: "a" });
    if (init?.method === "DELETE") deleted.push(url.includes("spotify") ? String(init.body) : url.split("?id=")[1]);
    return Response.json({ items: url.includes("spotify") ? [{ item: { uri: "spotify:track:x" } }] : [{ id: "row1" }] });
  });
  const confirm = async (token: string) => (await fetch(`${base}/panic`, { method: "POST", body: new URLSearchParams({ token }) })).text();

  const token = (await (await fetch(`${base}/panic`)).text()).match(/name="token" value="([^"]+)"/)![1];
  assert.match(await confirm(token), /Nothing was deleted/);
  assert.equal(deleted.length, 0);
  await new Promise((r) => setTimeout(r, 60));
  assert.match(await confirm(token), /Spotify: 1 removed. YouTube: 1 removed./);
  assert.match(await confirm(token), /Nothing was deleted/);
  assert.equal(deleted.length, 2);
  assert.deepEqual(await load(songs), []);
  assert.ok((await readdir(dir)).some((f) => f.startsWith("songs.backup-")));
});

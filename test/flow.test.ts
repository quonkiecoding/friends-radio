import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";

test("owner logs in, saves a playlist, and adding a song syncs it", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "radio-"));
  const config = join(dir, "config.json");
  const app = createApp(join(dir, "songs.json"), config, undefined, false);
  await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
  t.after(async () => {
    app.close();
    await rm(dir, { recursive: true });
  });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

  const real = globalThis.fetch;
  const added: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith(base)) return real(url, init);
    if (url.includes("/api/token")) return Response.json({ access_token: "a", refresh_token: "r" });
    if (url.endsWith("/me")) return Response.json({ id: "me", display_name: "Owner" });
    if (url.includes("itunes")) {
      return Response.json({ results: [{ trackId: 1, trackName: "Song", artistName: "Band", trackViewUrl: "https://example.com/1" }] });
    }
    if (url.includes("/search?")) return Response.json({ tracks: { items: [{ id: "x1", name: "Song", artists: [{ name: "Band" }] }] } });
    if (url.includes("/items")) {
      if (init?.method === "POST") added.push(String(init.body));
      return Response.json({ items: [], next: null });
    }
    return Response.json({ name: "Radio", owner: { id: "me" } });
  });
  const post = (path: string, fields: Record<string, string>) =>
    fetch(`${base}${path}`, { method: "POST", body: new URLSearchParams(fields).toString(), redirect: "manual" });

  const login = await post("/setup/keys", { target: "spotify", clientId: "c" });
  const state = new URL(login.headers.get("location")!).searchParams.get("state");
  assert.match(await (await fetch(`${base}/callback/spotify?code=k&state=${state}`)).text(), /Logged in as/);
  const saved = await post("/setup/playlist", { target: "spotify", link: "https://open.spotify.com/playlist/p" });
  assert.match(await saved.text(), /Verified: Radio/);
  assert.match(await (await post("/setup/test", {})).text(), /search works/);
  assert.equal(added.length, 0);

  await (await fetch(`${base}/search?q=song`)).text();
  const result = await (await post("/add", { key: "1", name: "Sam" })).text();
  assert.match(result, /Added! Spotify: 1 added/);
  assert.equal(added.length, 1);
  assert.equal((await loadConfig(config)).spotify?.synced?.["1"].remoteId, "x1");
});

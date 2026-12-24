import { test } from "node:test";
import assert from "node:assert/strict";
import { sync } from "../src/sync.ts";
import { playlistId } from "../src/services.ts";
import type { Config } from "../src/config.ts";

test("TIDAL playlist links", () => {
  for (const link of ["https://tidal.com/playlist/ab-12", "https://tidal.com/browse/playlist/ab-12?u", "https://listen.tidal.com/playlist/ab-12"]) assert.equal(playlistId("tidal", link), "ab-12");
  assert.equal(playlistId("tidal", "https://evil.com/playlist/ab-12"), null);
});

test("TIDAL gets 5 songs per run, and only Happify's own songs are removed", async (t) => {
  let songs = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, title: `Song ${i + 1}`, artist: "Stromae", album: "", appleUrls: {}, addedBy: "Sam", addedAt: "" }));
  const config: Config = { tidal: { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "Ours" } } };
  const items: string[] = ["n1"]; // song 1 was there before Happify
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.hostname === "auth.tidal.com") return Response.json({ access_token: "a" });
    if (url.pathname.endsWith("/users/me")) return Response.json({ data: { id: "u", attributes: { country: "BE" } } });
    if (url.pathname.endsWith("/searchResults")) {
      const n = url.searchParams.get("filter[query]")!.split(" ")[1];
      return Response.json({
        data: [{ relationships: { tracks: { data: [{ id: `n${n}`, type: "tracks" }] } } }],
        included: [{ type: "tracks", id: `n${n}`, attributes: { title: `Song ${n}` }, relationships: { artists: { data: [{ id: "s" }] } } }, { type: "artists", id: "s", attributes: { name: "Stromae" } }],
      });
    }
    assert.equal((init.headers as Record<string, string>).accept, "application/vnd.api+json");
    if (init.method === "GET") return Response.json({ data: items.map((id) => ({ id, type: "tracks", meta: { itemId: `i-${id}` } })), links: {} });
    const sent = JSON.parse(String(init.body)).data;
    if (init.method === "DELETE") { for (const row of sent) items.splice(items.indexOf(row.id), 1); return new Response(null, { status: 204 }); }
    if (items.includes(sent[0].id)) return Response.json({ meta: { skipped: [{ reason: "ALREADY_PRESENT" }] } });
    items.push(sent[0].id);
    return Response.json({});
  });
  const run = () => sync("", "", false, { load: async () => songs, loadConfig: async () => config, saveConfig: async () => {}, append: true });
  assert.match((await run()).join(), /4 added.*next check/);
  assert.match((await run()).join(), /2 added, 0 removed\./);
  assert.equal(items.length, 7);
  songs = [];
  assert.match((await run()).join(), /6 removed/);
  assert.deepEqual(items, ["n1"]);
});

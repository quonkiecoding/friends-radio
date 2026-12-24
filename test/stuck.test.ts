import { test } from "node:test";
import assert from "node:assert/strict";
import { sync } from "../src/sync.ts";

test("one song YouTube refuses does not hold back the next", async (t) => {
  const added: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.includes("/token")) return Response.json({ access_token: "a" });
    if (init.method === "POST") {
      const id = JSON.parse(init.body).snippet.resourceId.videoId;
      if (id === "BAD") return Response.json({ error: { message: "aborted", reason: "SERVICE_UNAVAILABLE" } }, { status: 409 });
      added.push(id);
      return Response.json({});
    }
    return Response.json({ items: [] });
  });
  const songs = ["BAD", "GOOD"].map((v, id) => ({ id: id + 1, title: v, artist: "A", album: "", appleUrls: {}, addedBy: "S", addedAt: "", fixes: { youtube: `https://music.youtube.com/watch?v=${v}` } }));
  const config = { youtube: { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "P" } } };
  const report = await sync("", "", false, { load: async () => songs, loadConfig: async () => config, saveConfig: async () => {}, append: true });
  assert.deepEqual(added, ["GOOD"]);
  assert.match(report.join(" "), /BAD/);
});

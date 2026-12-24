import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../cloud/worker.ts";

const sqlite = await import("node:sqlite").catch(() => null); // needs Node 22

test("songs added by hand are listed once and copied to the other playlist", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const account = (id: string) => ({ clientId: "c", refreshToken: "r", playlist: { id, name: "Ours" } });
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify({ spotify: account("S"), youtube: account("Y") }));

  const track = (id: string, name: string) => ({ id, name, artists: [{ name: "Stromae" }], album: { name: "A" } });
  const video = (id: string, title: string) => ({ id: `row-${id}`, snippet: { title, videoOwnerChannelTitle: "Stromae - Topic", publishedAt: "2026-12-02", resourceId: { videoId: id } } });
  // One song only in Spotify, one only in YouTube, one added by hand to both.
  const spotify = [track("T1", "Papaoutai"), track("T2", "Formidable")];
  const youtube = [video("V2", "Formidable"), video("V3", "Santé")];
  const posts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("token")) return Response.json({ access_token: "a" });
    if (init?.method === "POST") {
      posts.push(String(init.body));
      if (url.includes("spotify")) spotify.push(track("T3", "Santé"));
      else youtube.push(video("V1", "Papaoutai"));
      return Response.json({});
    }
    if (url.includes("spotify.com/v1/search")) return Response.json({ tracks: { items: [track("T3", "Santé")] } });
    if (url.includes("/tracks/T3")) return Response.json(track("T3", "Santé"));
    if (url.includes("youtube/v3/search")) return Response.json({ items: [{ id: { videoId: "V1" }, snippet: { title: "Papaoutai", channelTitle: "Stromae - Topic" } }] });
    if (url.includes("playlistItems")) return Response.json({ items: youtube.map((v) => ({ ...v, contentDetails: { videoId: v.snippet.resourceId.videoId } })) });
    if (url.includes("/items")) return Response.json({ items: spotify.map((item) => ({ item, added_at: "2026-12-01" })), next: null });
    return Response.json({ name: "Ours", images: [] });
  });

  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  const titles = db.prepare("SELECT data FROM songs").all().map((r: any) => JSON.parse(r.data).title).sort();
  assert.deepEqual(titles, ["Formidable", "Papaoutai", "Santé"]);
  assert.equal(posts.length, 2); // one to each service, and nothing doubled
  assert.equal(spotify.length, 3);
  assert.equal(youtube.length, 3);

  // Removing on the admin page must not let a slow playlist bring the song back.
  const santé = db.prepare("SELECT id FROM songs WHERE data LIKE '%Santé%'").get() as { id: number };
  await worker.fetch(new Request("https://x/api/owner/remove", { method: "POST", headers: { authorization: "Bearer boss" }, body: JSON.stringify({ id: santé.id }) }), env);
  await worker.scheduled({}, env);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM songs").get()!.n, 2);
});

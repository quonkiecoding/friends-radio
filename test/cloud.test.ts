import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import worker from "../cloud/worker.ts";

const sqlite = await import("node:sqlite").catch(() => null); // needs Node 22

test("hosted list: invite code, duplicates, owner pull and rate limit", { skip: !sqlite }, async () => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  const call = (path: string, code: string, body?: unknown) =>
    worker.fetch(new Request(`https://x${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${code}` }, body: body ? JSON.stringify(body) : undefined }), env);
  const song = { id: 1, title: "Alors on danse", artist: "Stromae", addedBy: "Sam" };
  assert.equal((await call("/api/songs", "wrong")).status, 401);
  assert.equal((await call("/api/owner", "friends")).status, 401);
  assert.equal((await call("/api/songs", "friends", song)).status, 201);
  assert.equal((await call("/api/songs", "friends", song)).status, 409);
  assert.equal(((await (await call("/api/owner", "boss")).json()) as any[]).length, 1);
  await call("/api/owner", "boss", [1]);
  assert.deepEqual(await (await call("/api/owner", "boss")).json(), []);
  assert.equal((await call("/api/owner/invite", "friends", { code: "new-code-123" })).status, 401);
  assert.equal((await call("/api/owner/invite", "boss", { code: "new-code-123" })).status, 200);
  assert.equal((await call("/api/songs", "friends")).status, 401);
  assert.equal((await call("/api/songs", "new-code-123")).status, 200);
  await call("/api/owner/remove", "boss", { id: 1 });
  assert.deepEqual(await (await call("/api/owner/songs", "boss")).json(), []);
  const setup = (name: string, body: unknown) => call(`/api/owner/setup/${name}`, "boss", body);
  const { url } = (await (await setup("keys", { target: "spotify", clientId: "abc" })).json()) as { url: string };
  assert.ok(url.includes(encodeURIComponent("https://x/callback/spotify")));
  assert.match(await (await call("/callback/spotify?code=1&state=forged", "")).text(), /Login failed/);
  assert.match(((await (await setup("sync", {})).json()) as any).message, /Nothing to sync/);
  await setup("apple", { link: "https://music.apple.com/be/playlist/x" });
  assert.equal(((await (await call("/api/playlists", "")).json()) as any[]).length, 1);
  assert.equal((await setup("deezer", { link: "https://example.com/playlist/1" })).status, 400);
  assert.equal((await setup("deezer", { link: "https://www.deezer.com/playlist/1" })).status, 200);
  assert.equal(((await (await call("/api/playlists", "")).json()) as any[]).length, 2);
  const scare = async () => (await (await call("/api/scare", "")).json()) as { id?: string; age?: number };
  assert.deepEqual(await scare(), {});
  const jpeg = "data:image/jpeg;base64,/9j/4AAQ";
  assert.equal((await call("/api/owner/cover", "friends", { own: true, data: jpeg })).status, 401);
  assert.equal((await call("/api/owner/cover", "boss", { own: true })).status, 400);
  assert.equal((await call("/api/owner/cover", "boss", { own: true, data: "data:text/html;base64,PGI+" })).status, 400);
  assert.equal((await call("/api/owner/cover", "boss", { own: true, data: jpeg })).status, 200);
  const image = async () => ((await (await call("/api/songs", "new-code-123")).json()) as any).image as string | undefined;
  const address = (await image())!;
  assert.match(address, /^\/api\/cover\?v=\d+$/);
  assert.equal((await call(address, "")).headers.get("content-type"), "image/jpeg");
  await call("/api/owner/cover", "boss", { own: false });
  assert.equal(await image(), undefined);
  assert.equal((await call("/api/owner/scare", "friends", {})).status, 401);
  assert.equal((await call("/api/owner/scare", "boss", {})).status, 200);
  const sent = await scare();
  assert.ok(sent.id && sent.age! < 5000);
  for (let i = 0; i < 300; i++) await call("/api/songs", "wrong");
  assert.equal((await call("/api/songs", "friends")).status, 429);
});

test("a song added online is sent to the Spotify playlist", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const config = { spotify: { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "Ours" } } };
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify(config));
  const posts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a" });
    if (url.includes("/search")) return Response.json({ tracks: { items: [{ id: "T1", name: "Alors on danse", artists: [{ name: "Stromae" }] }] } });
    if (init?.method === "POST") { posts.push(String(init.body)); return Response.json({}); }
    return Response.json({ items: [], next: null });
  });
  const body = JSON.stringify({ id: 1, title: "Alors on danse", artist: "Stromae", addedBy: "Sam" });
  const jobs: Promise<unknown>[] = [];
  await worker.fetch(new Request("https://x/api/songs", { method: "POST", headers: { authorization: "Bearer friends" }, body }), env, { waitUntil: (j) => void jobs.push(j) });
  await Promise.all(jobs);
  assert.deepEqual(posts.map((p) => JSON.parse(p)), [{ uris: ["spotify:track:T1"] }]);
  // A later song with a smaller Apple number must still be listed second.
  await new Promise((r) => setTimeout(r, 5));
  await worker.fetch(new Request("https://x/api/songs", { method: "POST", headers: { authorization: "Bearer friends" }, body: JSON.stringify({ id: 9, title: "Formidable", artist: "Stromae", addedBy: "Sam" }) }), env);
  await new Promise((r) => setTimeout(r, 5));
  await worker.fetch(new Request("https://x/api/songs", { method: "POST", headers: { authorization: "Bearer friends" }, body: JSON.stringify({ id: 2, title: "Tous les memes", artist: "Stromae", addedBy: "Sam" }) }), env);
  const listed = (await (await worker.fetch(new Request("https://x/api/songs", { headers: { authorization: "Bearer friends" } }), env)).json()) as { songs: { title: string }[] };
  assert.deepEqual(listed.songs.map((s) => s.title), ["Alors on danse", "Formidable", "Tous les memes"]);
});

test("songs already in the Spotify playlist are listed first, with its name and picture", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const config = { spotify: { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "Old name" } } };
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify(config));
  const remote = [{ item: { id: "OLD", name: "Papaoutai", artists: [{ name: "Stromae" }] } }];
  let songsFail = false, noPicture = false;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a" });
    if (songsFail && url.includes("/items")) return new Response("", { status: 400 });
    if (url.includes("/search")) return Response.json({ tracks: { items: [{ id: "NEW", name: "Formidable", artists: [{ name: "Stromae" }] }] } });
    if (init?.method === "POST") { remote.push({ item: { id: "NEW", name: "Formidable", artists: [{ name: "Stromae" }] } }); return Response.json({}); }
    if (url.includes("/items")) return Response.json({ items: remote, next: null });
    return Response.json({ name: "Zomer", images: noPicture ? null : [{ url: "https://i.scdn.co/image/x" }] });
  });
  const headers = { authorization: "Bearer friends" };
  const add = (id: number, title: string) => worker.fetch(new Request("https://x/api/songs", { method: "POST", headers, body: JSON.stringify({ id, title, artist: "Stromae", addedBy: "Sam" }) }), env);
  assert.equal((await add(1, "Papaoutai")).status, 409);
  assert.equal((await add(2, "Formidable")).status, 201);
  const shown = (await (await worker.fetch(new Request("https://x/api/songs", { headers }), env)).json()) as any;
  assert.equal(shown.name, "Zomer");
  assert.equal(shown.image, "https://i.scdn.co/image/x");
  assert.deepEqual(shown.songs.map((s: any) => [s.title, s.addedBy]), [["Papaoutai", undefined], ["Formidable", "Sam"]]);
  // The picture survives a failed song read, and an answer without a picture.
  const reread = async () => {
    db.prepare("UPDATE settings SET v = json_set(v, '$.at', 0) WHERE k = 'snapshot'").run();
    return ((await (await worker.fetch(new Request("https://x/api/songs", { headers }), env)).json()) as any).image;
  };
  songsFail = true;
  assert.equal(await reread(), "https://i.scdn.co/image/x");
  songsFail = false;
  noPicture = true;
  assert.equal(await reread(), "https://i.scdn.co/image/x");
});

test("the owner sees every playlist song, and can remove one or empty the playlist in batches", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const config = { spotify: { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "Ours" } } };
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify(config));
  let remote = Array.from({ length: 130 }, (_, i) => `T${i}`);
  let deletes = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a" });
    if (init?.method === "DELETE") {
      deletes++;
      const gone = JSON.parse(String(init.body)).items.map((i: any) => i.uri.split(":")[2]);
      assert.ok(gone.length <= 100);
      remote = remote.filter((id) => !gone.includes(id));
      return Response.json({});
    }
    if (url.includes("/items")) {
      const from = Number(new URL(url).searchParams.get("offset") ?? 0);
      return Response.json({ items: remote.slice(from, from + 50).map((id) => ({ item: { id, name: id, artists: [{ name: "A" }] } })), next: from + 50 < remote.length ? `https://api.spotify.com/v1/playlists/P/items?offset=${from + 50}` : null });
    }
    return Response.json({ name: "Ours", images: [] });
  });
  const owner = async (path: string, body?: unknown) =>
    (await worker.fetch(new Request(`https://x/api/owner/${path}`, { method: body ? "POST" : "GET", headers: { authorization: "Bearer boss" }, body: body ? JSON.stringify(body) : undefined }), env)).json() as Promise<any>;
  assert.equal((await owner("songs")).length, 130);
  await owner("remove", { spotify: "T0" });
  assert.equal((await owner("songs")).length, 129);
  // Without the extra choice, songs from before Happify stay.
  await owner("remove", { all: "DELETE" });
  assert.equal(remote.length, 129);
  deletes = 0;
  assert.equal((await owner("remove", { all: "DELETE", playlist: true })).more, false);
  assert.equal(deletes, 2);
  assert.deepEqual(await owner("songs"), []);
});

test("owner removals also reach YouTube, including videos from before Happify", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const account = { clientId: "c", refreshToken: "r", playlist: { id: "P", name: "Ours" } };
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify({ spotify: account, youtube: { ...account, clientSecret: "s" } }));
  let videos = [["1", "Gossip (Official Audio)", "Tame Impala - Topic"], ["2", "Gossip", "Somebody Else"], ["3", "oh yeah?", "Steve Lacy - Topic"]];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("token")) return Response.json({ access_token: "a" });
    if (url.includes("googleapis.com/youtube")) {
      if (init?.method === "DELETE") { videos = videos.filter((v) => v[0] !== new URL(url).searchParams.get("id")); return new Response(""); }
      return Response.json({ items: videos.map(([id, title, channel]) => ({ id, snippet: { title, videoOwnerChannelTitle: channel, resourceId: { videoId: `v${id}` } } })) });
    }
    if (init?.method === "DELETE") return Response.json({});
    if (url.includes("/items")) return Response.json({ items: [{ item: { id: "G", name: "Gossip", artists: [{ name: "Tame Impala" }] } }], next: null });
    return Response.json({ name: "Ours", images: [] });
  });
  const owner = async (path: string, body?: unknown) =>
    (await worker.fetch(new Request(`https://x/api/owner/${path}`, { method: body ? "POST" : "GET", headers: { authorization: "Bearer boss" }, body: body ? JSON.stringify(body) : undefined }), env)).json() as Promise<any>;
  await owner("songs");
  assert.match((await owner("remove", { spotify: "G" })).message, /Removed from Spotify\. Removed from YouTube/);
  assert.deepEqual(videos.map((v) => v[0]), ["2", "3"]);
  await owner("remove", { all: "DELETE", playlist: true });
  assert.deepEqual(videos, []);
});

test("songs added by hand in Spotify show the name the owner gave", { skip: !sqlite }, async (t) => {
  const sql = new sqlite!.DatabaseSync(":memory:");
  const statement = (query: string) => {
    let values: any[] = [];
    const s = {
      bind: (...v: any[]) => ((values = v), s),
      first: async () => sql.prepare(query).get(...values) ?? null,
      all: async () => ({ results: sql.prepare(query).all(...values) }),
      run: async () => sql.prepare(query).run(...values),
    };
    return s;
  };
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" } as any;
  const get = (path: string, key: string, body?: unknown) => worker.fetch(new Request("https://x" + path, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + key }, body: body ? JSON.stringify(body) : undefined }), env);
  await get("/api/songs", "friends");
  await env.DB.prepare("INSERT INTO settings VALUES ('config', ?)").bind(JSON.stringify({ spotify: { clientId: "c", refreshToken: "r", user: { id: "me", name: "Owner" }, playlist: { id: "P", name: "P" } } })).run();
  t.mock.method(globalThis, "fetch", async (input: any) => {
    const url = String(input);
    if (url.includes("/token")) return Response.json({ access_token: "a" });
    if (url.endsWith("/me")) return Response.json({ images: [{ url: "https://img/me" }] });
    if (url.includes("/items")) return Response.json({ items: ["me", "pal"].map((id) => ({ added_by: { id }, item: { id: "T" + id, name: id, artists: [{ name: "A" }] } })) });
    return Response.json({ name: "P" });
  });
  const listed: any = await (await get("/api/owner/people", "boss")).json();
  assert.deepEqual(listed.map((p: any) => [p.id, p.url]), [["pal", "https://open.spotify.com/user/pal"]]);
  await get("/api/owner/people", "boss", { id: "pal", name: "Lea" });
  const shown: any = await (await get("/api/songs", "friends")).json();
  assert.deepEqual(shown.songs.map((s: any) => [s.addedBy, s.picture]), [["Owner", "https://img/me"], ["Lea", undefined]]);
});

test("phones can search through Spotify, and the exact track is kept", { skip: !sqlite }, async (t) => {
  const sql = new sqlite!.DatabaseSync(":memory:");
  const statement = (query: string) => {
    let values: any[] = [];
    const s = {
      bind: (...v: any[]) => ((values = v), s),
      first: async () => sql.prepare(query).get(...values) ?? null,
      all: async () => ({ results: sql.prepare(query).all(...values) }),
      run: async () => sql.prepare(query).run(...values),
    };
    return s;
  };
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  const call = (path: string, body?: unknown) => worker.fetch(new Request("https://x" + path, { method: body ? "POST" : "GET", headers: { authorization: "Bearer friends" }, body: body ? JSON.stringify(body) : undefined }), env);
  await call("/api/songs");
  await env.DB.prepare("INSERT INTO settings VALUES ('config', ?)").bind(JSON.stringify({ spotify: { clientId: "c", refreshToken: "r" } })).run();
  const id = "4uLU6hMCjMI75M1A2tKUQC";
  let logins = 0;
  t.mock.method(globalThis, "fetch", async (input: any) => {
    if (String(input).includes("/token")) return logins++, Response.json({ access_token: "a" });
    return Response.json({ tracks: { items: [{ id, name: "Formidable", artists: [{ name: "Stromae" }], album: { name: "Racine", images: [{ url: "https://i.scdn.co/image/a" }] } }] } });
  });
  const found: any = await (await call("/api/search?term=formidable&country=BE")).json();
  await call("/api/search?term=formidable&country=FR");
  assert.equal(logins, 1);
  const [hit] = found.results;
  assert.equal((await call("/api/songs", { id: hit.trackId, spotify: hit.spotify, title: hit.trackName, artist: hit.artistName, artwork: hit.artworkUrl100, addedBy: "Sam" })).status, 201);
  const saved = JSON.parse((await env.DB.prepare("SELECT data FROM songs").first() as any).data);
  assert.equal(saved.fixes.spotify, `https://open.spotify.com/track/${id}`);
  assert.equal(saved.artwork, "https://i.scdn.co/image/a");
});

test("the main page names its own address for link previews", async () => {
  const html = readFileSync(new URL("../cloud/public/index.html", import.meta.url), "utf8");
  const env = { ASSETS: { fetch: async () => new Response(html) } };
  const page = await (await worker.fetch(new Request("https://happify.example.workers.dev/"), env as any)).text();
  assert.match(page, /property="og:image" content="https:\/\/happify\.example\.workers\.dev\/preview\.png"/);
  assert.ok(!page.includes('content="__SITE__'));
});

test("a second Spotify app can be set up, switched to and switched back", { skip: !sqlite }, async (t) => {
  const db = new sqlite!.DatabaseSync(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  const env = { DB: { prepare: statement }, INVITE_CODE: "friends", OWNER_KEY: "boss" };
  await worker.fetch(new Request("https://x/api/playlists"), env);
  const synced = { "1": { remoteId: "T1", added: true } };
  const first = { clientId: "one", refreshToken: "r1", user: { id: "me", name: "Me" }, playlist: { id: "P", name: "Ours" }, synced };
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify({ spotify: first }));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/api/token")) return Response.json({ access_token: "a", refresh_token: "r" });
    if (url.endsWith("/me")) return Response.json({ id: "me", display_name: "Me" });
    return Response.json({ name: "Ours", owner: { id: "me" }, images: [], items: [] });
  });
  const setup = async (name: string, body: unknown) =>
    (await worker.fetch(new Request(`https://x/api/owner/setup/${name}`, { method: "POST", headers: { authorization: "Bearer boss" }, body: JSON.stringify(body) }), env)).json() as Promise<any>;
  const saved = () => JSON.parse((db.prepare("SELECT v FROM settings WHERE k = 'config'").get() as any).v);
  // Nothing to switch to yet, and the same app cannot be used twice.
  assert.match((await setup("switch", { slot: 2 })).error, /Connect app 2/);
  assert.match((await setup("keys", { target: "spotify", slot: 2, clientId: "one" })).error, /own/);
  // Setting up app 2 leaves app 1 in use and untouched.
  const { url } = await setup("keys", { target: "spotify", slot: 2, clientId: "two" });
  await worker.fetch(new Request(`https://x/callback/spotify?code=1&state=${new URL(url).searchParams.get("state")}`), env);
  await setup("playlist", { target: "spotify", slot: 2, link: "https://open.spotify.com/playlist/P" });
  assert.deepEqual(saved().spotify, first);
  assert.equal(saved().otherSpotify.playlist.id, "P");

  await setup("switch", { slot: 2 });
  assert.equal(saved().spotify.clientId, "two");
  // Same playlist, so app 2 knows which songs Happify added.
  assert.deepEqual(saved().spotify.synced, synced);
  const status = await setup("status", {});
  assert.deepEqual([status.using, status.spotify.playlist, status.spotify2.playlist], [2, "Ours", "Ours"]);
  await setup("switch", { slot: 1 });
  assert.equal(saved().spotify.clientId, "one");
  assert.equal(saved().otherSpotify.clientId, "two");
  assert.equal(saved().spotifySlot, 1);
});

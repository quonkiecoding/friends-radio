// Hosted shared list. Friends need the invite code; the owner pulls new songs with OWNER_KEY.
import { setup, callback, playlists, runSync, read, write, spotifyPlaylist, removeSong, removeAll, people, savePerson, searchSpotify, recordLimits, type Track, type People } from "./owner.ts";
import { watch } from "./watch.ts";
import { buildLinks } from "../src/links.ts";
import { pickTrack } from "../src/match.ts";

interface Statement {
  bind(...values: unknown[]): Statement;
  first(): Promise<any>;
  all(): Promise<{ results: any[] }>;
  run(): Promise<unknown>;
}
export interface Env { ASSETS?: { fetch(request: Request): Promise<Response> }; DB: { prepare(sql: string): Statement }; INVITE_CODE: string; OWNER_KEY: string }

const json = (status: number, data: unknown) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

// The Worker makes its own tables, so a deploy from GitHub needs no extra database step.
const ready = new WeakSet<object>();
async function prepareTables(env: Env) {
  if (ready.has(env.DB)) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS songs (id INTEGER PRIMARY KEY, dedup TEXT NOT NULL UNIQUE, data TEXT NOT NULL, pulled INTEGER NOT NULL DEFAULT 0)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)").run();
  ready.add(env.DB);
}

// Counts a hit and says whether it is still within the limit for this time window.
async function allowed(env: Env, name: string, limit: number, seconds: number) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("DELETE FROM hits WHERE until <= ?").bind(now).run();
  const row = await env.DB.prepare("INSERT INTO hits VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n").bind(name, now + seconds).first();
  return row.n <= limit;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
const link = (v: unknown, host: RegExp) => {
  try {
    const url = new URL(String(v));
    return url.protocol === "https:" && host.test(url.hostname) ? url.href : undefined;
  } catch { return undefined; }
};

// Never trust the phone: keep only known fields and Apple's own addresses.
function clean(body: any) {
  // A song found through Spotify already knows its exact track there.
  const track = /^[A-Za-z0-9]{22}$/.test(body?.spotify) ? String(body.spotify) : undefined;
  const song = {
    ...(track && { fixes: { spotify: `https://open.spotify.com/track/${track}` } }),
    id: Number(body?.id), title: text(body?.title), artist: text(body?.artist), album: text(body?.album),
    duration: Number(body?.duration) > 0 ? Math.round(Number(body.duration)) : undefined,
    artwork: link(body?.artwork, /(\.mzstatic\.com|^i\.scdn\.co)$/),
    appleUrls: { BE: link(body?.url, /^music\.apple\.com$/) },
    addedBy: text(body?.addedBy).slice(0, 30), addedAt: new Date().toISOString(),
  };
  return Number.isSafeInteger(song.id) && song.id > 0 && song.title && song.artist && song.addedBy ? song : null;
}

const asSpotify = (t: Track) => ({ id: t.id || "local", name: t.title, artists: t.artists.map((name) => ({ name })), album: { name: t.album } });
const spotifyLink = (id: string) => (id ? { spotify: `https://open.spotify.com/track/${id}` } : {});

// What the website shows: the Spotify playlist in its own order (songs already there come
// first, because sync only adds at the end), then songs that have not reached it yet.
async function shared(env: Env, force = false) {
  const snapshot = await spotifyPlaylist(env, force);
  const { results } = await env.DB.prepare("SELECT data FROM songs ORDER BY json_extract(data, '$.addedAt')").all();
  const web = results.map((r) => JSON.parse(r.data));
  const config = (await read(env, "config")) ?? {};
  const synced: Record<string, { remoteId: string; added: boolean }> = config.spotify?.synced ?? {};
  const youtube = config.youtube?.playlist ? (config.youtube.synced ?? {}) : undefined;
  const named: People = (await read(env, "people")) ?? {};
  const tidal = config.tidal?.playlist ? (config.tidal.synced ?? {}) : undefined;
  // Only songs known to be on TIDAL get a link there.
  const tidalLink = (id: number): [string, string][] => (tidal?.[id] ? [["TIDAL", `https://tidal.com/track/${tidal[id].remoteId}`]] : []);
  const owner = config.spotify?.user;
  // Who added it in Spotify. Songs Happify put there itself show the owner's account, so they do not count.
  const ours = new Set(Object.values(synced).filter((s) => s.added).map((s) => s.remoteId));
  const adder = (t: Track) => {
    if (!t.by || ours.has(t.id)) return {};
    const who = t.by === owner?.id ? owner : Object.hasOwn(named, t.by) ? named[t.by] : undefined;
    return who ? { addedBy: who.name, picture: who.picture || undefined } : {};
  };
  const waiting = new Map<number, any>(web.map((s) => [s.id, s]));
  const view = (s: any, id = "") => ({ id: s.id as number | undefined, spotify: id || undefined, waiting: !id, title: s.title, artist: s.artist, artwork: s.artwork, album: s.album, duration: s.duration, addedBy: s.addedBy, noYoutube: !!youtube && !youtube[s.id], noTidal: !!tidal && !tidal[s.id], links: [...buildLinks({ ...s, fixes: { ...spotifyLink(id), ...s.fixes } }), ...tidalLink(s.id)] });
  const songs = (snapshot?.tracks ?? []).map((t) => {
    const left = [...waiting.values()];
    const match = left.find((s) => synced[s.id]?.remoteId === t.id) ?? left.find((s) => pickTrack(s, [asSpotify(t)]));
    if (match) {
      waiting.delete(match.id);
      return { ...view(match, t.id), ...(!match.addedBy && adder(t)), album: t.album || match.album, duration: t.duration ?? match.duration, waiting: false };
    }
    const artist = t.artists.join(", ");
    return { id: undefined, spotify: t.id || undefined, waiting: false, title: t.title, artist, artwork: t.artwork, album: t.album, duration: t.duration, ...adder(t), links: buildLinks({ id: 0, title: t.title, artist, album: t.album, appleUrls: {}, fixes: spotifyLink(t.id) }) };
  });
  // The owner's own picture wins over Spotify's while it is chosen.
  const cover = await read(env, "cover");
  const image = cover?.own && cover.data ? `/api/cover?v=${cover.at}` : snapshot?.image;
  return { name: snapshot?.name, image, songs: [...songs, ...[...waiting.values()].map((s) => view(s))] };
}

export default {
  // Runs on the timer set in wrangler.toml.
  async scheduled(_event: unknown, env: Env) {
    await prepareTables(env);
    recordLimits(env);
    await watch(env);
  },

  async fetch(request: Request, env: Env, ctx?: { waitUntil(job: Promise<unknown>): void }): Promise<Response> {
    const { pathname: path, origin } = new URL(request.url);
    // Link previews need the picture's full address, so the main page gets this site's own.
    // A fresh request: a "not changed" answer would have no page to fill in.
    if (path === "/" && env.ASSETS) {
      const page = await env.ASSETS.fetch(new Request(request.url));
      return new Response((await page.text()).replaceAll("__SITE__", origin), { status: page.status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    }
    const ip = request.headers.get("cf-connecting-ip") ?? "local";
    await prepareTables(env);
    recordLimits(env);
    // Open pages ask this every few seconds. It only reads, and is left out of the request limit.
    if (path === "/api/scare") {
      const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'scare'").first();
      // The age is worked out here, so a phone with a wrong clock does not matter.
      if (!row) return json(200, {});
      const [time, film = "horsejumpscare"] = String(row.v).split(":");
      return json(200, { id: row.v, age: Date.now() - Number(time), film });
    }
    // Counted before any code is checked, so guessing is limited too. The admin page needs more requests.
    const admin = path.startsWith("/api/owner");
    if (!(await allowed(env, `${admin ? "owner" : "all"}:${ip}`, 300, 600))) return json(429, { error: "Too many requests. Try again in 10 minutes." });
    // Public, because an <img> cannot send the invite code. The address changes with each new picture.
    if (path === "/api/cover") {
      const [, type, data] = /^data:(image\/[a-z]+);base64,(.+)$/.exec((await read(env, "cover"))?.data ?? "") ?? [];
      if (!data) return json(404, { error: "No picture." });
      return new Response(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
    }
    if (path.startsWith("/callback/")) return callback(env, new URL(request.url));
    if (path === "/api/playlists") return json(200, await playlists(env));
    const given = request.headers.get("authorization") ?? "";
    const is = (secret: string) => !!secret && given === `Bearer ${encodeURIComponent(secret)}`;

    if (path.startsWith("/api/owner")) {
      if (!is(env.OWNER_KEY)) return json(401, { error: "Wrong owner key." });
      if (path.startsWith("/api/owner/setup/")) {
        try {
          return json(200, await setup(env, new URL(request.url), await request.json().catch(() => ({}))));
        } catch (error) {
          return json(400, { error: (error as Error).message });
        }
      }
      // The same list as the main page, read fresh from Spotify.
      if (path === "/api/owner/songs") return json(200, (await shared(env, true)).songs);
      if (path === "/api/owner/remove" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { id?: number; spotify?: string; all?: string; playlist?: boolean };
        try {
          if (body.all === "DELETE") return json(200, await removeAll(env, body.playlist === true));
          const spotify = /^\w+$/.test(body.spotify ?? "") ? body.spotify : undefined;
          return json(200, { message: await removeSong(env, Number(body.id) || undefined, spotify) });
        } catch (error) {
          return json(400, { error: (error as Error).message });
        }
      }
      if (path === "/api/owner/cover") {
        const saved = (await read(env, "cover")) ?? {};
        if (request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as { own?: boolean; data?: string };
          if (body.data !== undefined) {
            // The admin page shrinks every picture to a small JPEG before sending it.
            if (typeof body.data !== "string" || body.data.length > 900_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(body.data)) return json(400, { error: "That picture could not be saved." });
            saved.data = body.data;
            saved.at = Date.now();
          }
          saved.own = body.own === true;
          if (saved.own && !saved.data) return json(400, { error: "Choose a picture first." });
          await write(env, "cover", saved);
        }
        return json(200, { own: !!saved.own, image: saved.data ? `/api/cover?v=${saved.at}` : "" });
      }
      if (path === "/api/owner/people") {
        try {
          return json(200, request.method === "POST" ? await savePerson(env, await request.json().catch(() => ({}))) : await people(env));
        } catch (error) {
          return json(400, { error: (error as Error).message });
        }
      }
      if (path === "/api/owner/scare" && request.method === "POST") {
        const { film } = (await request.json().catch(() => ({}))) as { film?: string };
        await env.DB.prepare("INSERT INTO settings VALUES ('scare', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(`${Date.now()}${film === "fasthorse" ? ":fasthorse" : ""}`).run();
        return json(200, {});
      }
      if (path === "/api/owner/invite" && request.method === "POST") {
        const code = text(((await request.json().catch(() => ({}))) as { code?: string }).code);
        if (code.length < 8) return json(400, { error: "Use at least 8 characters." });
        await env.DB.prepare("INSERT INTO settings VALUES ('invite', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(code).run();
        return json(200, {});
      }
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT data FROM songs WHERE pulled = 0 ORDER BY json_extract(data, '$.addedAt')").all();
        return json(200, results.map((r) => JSON.parse(r.data)));
      }
      const ids = (await request.json().catch(() => [])) as number[];
      for (const id of ids.slice(0, 40)) await env.DB.prepare("UPDATE songs SET pulled = 1 WHERE id = ?").bind(id).run();
      return json(200, {});
    }

    // A code set on /admin replaces the one from the dashboard.
    const saved = await env.DB.prepare("SELECT v FROM settings WHERE k = 'invite'").first();
    if (!is(saved?.v ?? env.INVITE_CODE)) return json(401, { error: "Wrong invite code." });
    // For phones that cannot ask Apple themselves (iPhones are redirected to the Music app).
    if (path === "/api/search") {
      const query = new URL(request.url).searchParams;
      const term = text(query.get("term")), country = query.get("country") ?? "";
      if (!term || !["BE", "FR", "US"].includes(country)) return json(400, { error: "Bad search." });
      // Spotify first: Apple often refuses requests that come from Cloudflare.
      let why: string;
      try {
        return json(200, { results: await searchSpotify(env, term, country) });
      } catch (error) {
        why = `Spotify: ${(error as Error).message}`;
      }
      const params = new URLSearchParams({ media: "music", entity: "song", limit: "50", country, term });
      const apple = await fetch(`https://itunes.apple.com/search?${params}`).catch(() => null);
      const found = apple?.ok ? ((await apple.json().catch(() => null)) as { results?: unknown[] } | null) : null;
      if (found?.results) return json(200, { results: found.results });
      return json(502, { error: `${why}. Apple: ${apple ? `status ${apple.status}` : "no answer"}.` });
    }
    if (path !== "/api/songs") return json(404, { error: "Not found." });
    if (request.method === "GET") {
      const all = await shared(env);
      // Friends do not need the internal IDs.
      return json(200, { ...all, songs: all.songs.map(({ id, spotify, waiting, noYoutube, noTidal, ...song }: any) => song) });
    }
    if (request.method !== "POST") return json(405, { error: "Not allowed." });
    if (!(await allowed(env, `add:${ip}`, 200, 3600))) return json(429, { error: "200 songs an hour is the limit." });
    const song = clean(await request.json().catch(() => null));
    if (!song) return json(400, { error: "Enter your name and pick a song." });
    // Already in the Spotify playlist, for example from before Happify.
    if (pickTrack(song, ((await spotifyPlaylist(env))?.tracks ?? []).map(asSpotify))) return json(409, { error: "That song is already in the playlist." });
    const dedup = `${song.title}|${song.artist}`.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    const added = await env.DB.prepare("INSERT OR IGNORE INTO songs (id, dedup, data) VALUES (?, ?, ?) RETURNING id").bind(song.id, dedup, JSON.stringify(song)).first();
    if (added) {
      // Send it to the playlists right away, without making the friend wait.
      const job = runSync(env, false);
      if (ctx) ctx.waitUntil(job);
      else await job;
    }
    return added ? json(201, {}) : json(409, { error: "That song is already in the playlist." });
  },
};

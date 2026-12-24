// Owner setup and sync on Cloudflare. Keys and login tokens stay in D1 and are never sent to the browser.
import { startLogin, finishLogin, accessToken } from "../src/auth.ts";
import { api, whoAmI, verifyPlaylist } from "../src/services.ts";
import { remoteIds, removeRemote, onSpotifyLimit, type SpotifyLimit } from "../src/services.ts";
import { sync } from "../src/sync.ts";
import { sameSong } from "../src/youtube.ts";
import { tidalRemove } from "../src/tidal.ts";
import { TARGETS, type Account, type Config, type Target } from "../src/config.ts";
import { importManual } from "./watch.ts";
import { importList } from "./importlist.ts";
import type { Env } from "./worker.ts";

export async function read(env: Env, key: string): Promise<any> {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(key).first();
  return row ? JSON.parse(row.v) : undefined;
}
export const write = (env: Env, key: string, value: unknown) =>
  env.DB.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(key, JSON.stringify(value)).run();

// Saves Spotify's last 429 for the admin page.
export const recordLimits = (env: Env) =>
  onSpotifyLimit(async (limit) => {
    if (!limit) return env.DB.prepare("DELETE FROM settings WHERE k = 'spotifyLimit'").run();
    const old: SpotifyLimit | undefined = await read(env, "spotifyLimit");
    // A longer wait that Spotify already gave, and that is still running, stays.
    if (old?.until && old.until > Math.max(limit.at, limit.until ?? 0)) return;
    await write(env, "spotifyLimit", limit);
  });

export async function playlists(env: Env) {
  const config: Config = (await read(env, "config")) ?? {};
  const spotify = config.spotify?.playlist?.id, youtube = config.youtube?.playlist?.id, tidal = config.tidal?.playlist?.id;
  return [
    ["Spotify", spotify && `https://open.spotify.com/playlist/${spotify}`],
    ["YouTube Music", youtube && `https://music.youtube.com/playlist?list=${youtube}`],
    ["TIDAL", tidal && `https://tidal.com/playlist/${tidal}`],
    ["Deezer", await read(env, "deezer"), await read(env, "deezerTime")],
    ["Apple Music", await read(env, "apple")],
  ].filter((p) => p[1]);
}

// The redirect from Spotify or Google. Only a state the logged-in owner started is accepted, once.
export async function callback(env: Env, url: URL) {
  const pending = await read(env, "login");
  const code = url.searchParams.get("code");
  let message = "Login failed. Start again from the admin page.";
  if (pending && code && url.searchParams.get("state") === pending.state && url.pathname === `/callback/${pending.target}`) {
    const target = pending.target as Target;
    try {
      // Under the lock, so a running sync cannot overwrite the new login.
      await locked(env, async () => {
        await write(env, "login", null);
        const config: Config = await read(env, "config");
        const account = config[field(config, target, pending.slot)]!;
        try {
          const token = await finishLogin(target, account, url.origin + url.pathname, code, pending.verifier);
          account.refreshToken = token.refresh_token;
          account.user = await whoAmI(target, token.access_token);
          await write(env, "config", config);
          message = "Connected.";
        } catch {
          message = "Login failed. Check the keys and try again.";
        }
      });
    } catch {
      message = "The playlists are busy syncing. Wait a minute, then reload this page.";
    }
  }
  return new Response(`<p>${message} <a href="/admin">Back to admin</a></p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export interface Track { id: string; title: string; artists: string[]; album: string; artwork?: string; duration?: number; by?: string }
export interface Snapshot { at: number; list: string; name: string; image?: string; tracks: Track[] }

// One job at a time talks to the playlists (a lock that expires after a minute).
export async function lock(env: Env) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("DELETE FROM hits WHERE k = 'sync' AND until <= ?").bind(now).run();
  return !!(await env.DB.prepare("INSERT OR IGNORE INTO hits VALUES ('sync', 1, ?) RETURNING n").bind(now + 60).first());
}
export const unlock = (env: Env) => env.DB.prepare("DELETE FROM hits WHERE k = 'sync'").run();

// Waits a few seconds for a running sync to finish, then runs the job while holding the lock.
async function locked<T>(env: Env, job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; !(await lock(env)); attempt++) {
    if (attempt >= 5) throw new Error(BUSY);
    await new Promise((r) => setTimeout(r, 1000));
  }
  try {
    return await job();
  } finally {
    await unlock(env);
  }
}

const inUse = (config: Config) => config.spotifySlot ?? 1;
// Where the settings for this service (and, for Spotify, this numbered app) are kept.
const field = (config: Config, target: Target, slot: number) =>
  target === "spotify" && slot !== inUse(config) ? "otherSpotify" : target;

// Experimental: puts the other Spotify app in use. Everything else reads config.spotify, so it follows.
async function switchSpotify(env: Env, to: 1 | 2) {
  return locked(env, async () => {
    const config: Config = (await read(env, "config")) ?? {};
    if (to === inUse(config)) return { message: `App ${to} is already in use.` };
    const old = config.spotify, next = config.otherSpotify;
    if (!next?.refreshToken || !next.playlist) throw new Error(`Connect app ${to} and save its playlist first.`);
    try {
      await accessToken("spotify", next);
    } catch (error) {
      throw new Error(`App ${to} could not log in, so nothing changed. ${(error as Error).message}`);
    }
    // Same playlist: the record of what Happify added there holds for either app.
    const same = old?.playlist?.id === next.playlist.id;
    if (same) { next.synced = old!.synced; next.unmatched = old!.unmatched; }
    config.spotify = next;
    config.otherSpotify = old;
    config.spotifySlot = to;
    await write(env, "config", config);
    // Both belonged to the app that was in use before.
    await write(env, "searchToken", null);
    await outdate(env);
    return { message: `Now using Spotify app ${to}.${same ? "" : " It has a different playlist: press Sync now to fill it."}` };
  });
}
export const list = async (env: Env) => (await env.DB.prepare("SELECT data FROM songs ORDER BY json_extract(data, '$.addedAt')").all()).results.map((r) => JSON.parse(r.data));

// Reads the Spotify playlist's name, picture and songs, so the website can show them.
// The caller holds the lock: Spotify may replace the login token, which is saved here.
export async function readSpotify(env: Env, config: Config): Promise<Snapshot | undefined> {
  const account = config.spotify;
  if (!account?.playlist) return;
  const id = account.playlist.id;
  const old: Snapshot | undefined = (await read(env, "snapshot")) ?? undefined;
  let snapshot: Snapshot = old?.list === id ? old : { at: 0, list: id, name: account.playlist.name, tracks: [] };
  try {
    const token = await accessToken("spotify", account);
    await write(env, "config", config);
    // The owner's own name and picture. Spotify does not let an app look up anyone else's.
    if (account.user && account.user.picture === undefined) {
      const me = await api(token, "https://api.spotify.com/v1/me");
      account.user.picture = me.images?.[0]?.url ?? "";
      await write(env, "config", config);
    }
    const info = await api(token, `https://api.spotify.com/v1/playlists/${id}`);
    // Kept even if reading the songs fails below. No picture in the answer keeps the last one.
    snapshot = { ...snapshot, at: 0, name: info.name || snapshot.name, image: info.images?.[0]?.url || snapshot.image };
    const tracks: Track[] = [];
    let url: string | null = `https://api.spotify.com/v1/playlists/${id}/items?limit=50`;
    // Twenty pages (1000 songs) at most, to stay within the free plan's request limit.
    for (let n = 0; url && n < 20; n++) {
      const page: any = await api(token, url);
      for (const row of page.items ?? []) {
        const t = row.item ?? row.track;
        if (!t?.name) continue;
        tracks.push({ id: t.id ?? "", title: t.name, artists: (t.artists ?? []).map((a: any) => a.name), album: t.album?.name ?? "", artwork: t.album?.images?.at(-1)?.url, duration: t.duration_ms, by: row.added_by?.id });
      }
      url = page.next;
    }
    snapshot.tracks = tracks;
  } catch {
    // Spotify is unreachable or the login expired: keep showing what was read last.
  }
  snapshot.at = Date.now();
  await write(env, "snapshot", snapshot);
  return snapshot;
}

// Read again on the next visit, but keep the saved picture and songs in case Spotify does not answer.
// A copy of another playlist is ignored, because its ID does not match.
async function outdate(env: Env) {
  const saved: Snapshot | undefined = (await read(env, "snapshot")) ?? undefined;
  if (saved) await write(env, "snapshot", { ...saved, at: 0 });
}

// The saved copy, read again when it is more than two minutes old.
export async function spotifyPlaylist(env: Env, force = false): Promise<Snapshot | undefined> {
  const id = ((await read(env, "config")) as Config | undefined)?.spotify?.playlist?.id;
  if (!id) return;
  const saved: Snapshot | undefined = (await read(env, "snapshot")) ?? undefined;
  const current = saved?.list === id ? saved : undefined;
  if (current && !force && Date.now() - current.at < 120_000) return current;
  if (!(await lock(env))) return current;
  const before = (await list(env)).map((s) => s.id).join();
  let fresh: Snapshot | undefined;
  try {
    fresh = await readSpotify(env, (await read(env, "config")) ?? {});
  } finally {
    await unlock(env);
  }
  // A song added while we held the lock still has to be sent.
  if ((await list(env)).map((s) => s.id).join() !== before) await runSync(env, false);
  return fresh;
}

export type People = Record<string, { name: string; picture?: string }>;

// Spotify accounts that added songs by hand, for the owner to give a name.
export async function people(env: Env) {
  const config: Config = (await read(env, "config")) ?? {};
  const snapshot = await spotifyPlaylist(env, true);
  const named: People = (await read(env, "people")) ?? {};
  const ours = new Set(Object.values(config.spotify?.synced ?? {}).filter((s) => s.added).map((s) => s.remoteId));
  const count = new Map<string, number>();
  for (const t of snapshot?.tracks ?? []) {
    if (t.by && t.by !== config.spotify?.user?.id && !ours.has(t.id)) count.set(t.by, (count.get(t.by) ?? 0) + 1);
  }
  return [...count].map(([id, songs]) => ({ id, songs, url: `https://open.spotify.com/user/${encodeURIComponent(id)}`, name: named[id]?.name ?? "", picture: named[id]?.picture ?? "" }));
}

// An empty name removes it again.
export async function savePerson(env: Env, body: any) {
  const id = String(body?.id ?? ""), name = String(body?.name ?? "").trim().slice(0, 30), picture = String(body?.picture ?? "").trim();
  if (!id || id.length > 100 || id === "__proto__") throw new Error("Unknown Spotify account.");
  if (picture && !/^https:\/\/\S{1,500}$/.test(picture)) throw new Error("The picture link must start with https://");
  const named: People = (await read(env, "people")) ?? {};
  if (name) named[id] = { name, picture: picture || undefined };
  else delete named[id];
  await write(env, "people", named);
  return { message: name ? "Saved." : "Name removed." };
}

// A Spotify login for searching, kept for 50 minutes. It is renewed under the lock, because
// Spotify may replace the login token at that moment.
async function searchToken(env: Env): Promise<string | undefined> {
  const saved = await read(env, "searchToken");
  if (saved?.until > Date.now()) return saved.token;
  if (!((await read(env, "config")) as Config | undefined)?.spotify?.refreshToken) return;
  for (let attempt = 0; !(await lock(env)); attempt++) {
    if (attempt >= 3) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const before = (await list(env)).map((s) => s.id).join();
  let token: string;
  try {
    const config: Config = await read(env, "config");
    token = await accessToken("spotify", config.spotify!);
    await write(env, "config", config);
    await write(env, "searchToken", { token, until: Date.now() + 3_000_000 });
  } finally {
    await unlock(env);
  }
  // A song added while we held the lock still has to be sent.
  if ((await list(env)).map((s) => s.id).join() !== before) await runSync(env, false);
  return token;
}

// Spotify search, answered in the same shape as Apple's so the website ranks both alike.
export async function searchSpotify(env: Env, term: string, market: string) {
  const token = await searchToken(env);
  if (!token) throw new Error("Spotify is not connected or busy");
  const params = new URLSearchParams({ q: term, type: "track", limit: "10", market });
  try {
    const found = await api(token, `https://api.spotify.com/v1/search?${params}`);
    return (found.tracks?.items ?? []).filter((t: any) => t?.id).map((t: any) => ({
      // A number made from the Spotify ID, far above Apple's song numbers.
      trackId: 1e12 + [...String(t.id)].reduce((h, c) => (h * 131 + c.charCodeAt(0)) % 1e12, 7),
      spotify: t.id, trackName: t.name, artistName: t.artists.map((a: any) => a.name).join(", "),
      collectionName: t.album?.name, collectionArtistName: t.album?.artists?.[0]?.name,
      trackTimeMillis: t.duration_ms, artworkUrl100: t.album?.images?.at(-1)?.url,
    }));
  } catch (error) {
    await write(env, "searchToken", null);
    throw error;
  }
}

// Copies the online list to the playlists and keeps the result for the admin page.
export async function runSync(env: Env, retry: boolean): Promise<string> {
  // One sync at a time, so two quick additions cannot swap places or double up.
  if (!(await lock(env))) return "A sync is already running. Press Sync again in a minute.";
  let message = "";
  try {
    let songs = await list(env);
    // Run again if the list changed meanwhile (ten rounds at most).
    for (let round = 0; round < 10; round++) {
      const config: Config = (await read(env, "config")) ?? {};
      // Kept in memory and written once, to stay within the free plan's query limit.
      message = (await sync("", "", retry, { load: async () => songs, loadConfig: async () => config, saveConfig: async () => {}, append: true })).join(" ");
      await write(env, "config", config);
      const before = songs.map((s) => s.id).join();
      songs = await list(env);
      if (songs.map((s) => s.id).join() === before) break;
    }
    // Show the result on the website straight away.
    await readSpotify(env, (await read(env, "config")) ?? {});
  } catch (error) {
    message = `Sync failed: ${(error as Error).message}`;
  } finally {
    await unlock(env);
  }
  await write(env, "report", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${message}`);
  return message;
}

const BUSY = "The playlists are busy syncing. Wait a minute and try again.";

// Up to 100 songs per request, to stay within the free plan's request limit.
async function removeFromSpotify(token: string, playlist: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += 100) {
    const items = ids.slice(i, i + 100).map((id) => ({ uri: `spotify:track:${id}` }));
    await api(token, `https://api.spotify.com/v1/playlists/${playlist}/items`, "DELETE", { items });
  }
}

// Keeps the saved copy right even before Spotify is read again.
async function forget(env: Env, ids: string[]) {
  const snapshot: Snapshot | undefined = (await read(env, "snapshot")) ?? undefined;
  if (!snapshot) return;
  await write(env, "snapshot", { ...snapshot, at: 0, tracks: snapshot.tracks.filter((t) => !ids.includes(t.id)) });
}

const YOUTUBE = "https://www.googleapis.com/youtube/v3";

// Every video in the playlist, including ones that were there before Happify.
export async function youtubeRows(token: string, playlist: string) {
  const rows: { row: string; video: string; title: string; channel: string; added?: string }[] = [];
  let next = "";
  for (let n = 0; n < 20; n++) {
    const page = await api(token, `${YOUTUBE}/playlistItems?part=snippet&maxResults=50&playlistId=${playlist}${next}`);
    for (const item of page.items) rows.push({ row: item.id, video: item.snippet.resourceId?.videoId, title: item.snippet.title, channel: item.snippet.videoOwnerChannelTitle ?? "", added: item.snippet.publishedAt });
    if (!page.nextPageToken) break;
    next = `&pageToken=${page.nextPageToken}`;
  }
  return rows;
}

async function removeRow(token: string, row: string) {
  try {
    await api(token, `${YOUTUBE}/playlistItems?id=${row}`, "DELETE");
  } catch (error) {
    // Already gone: YouTube can still list a video for a moment after removing it.
    if (!(error as Error).message.includes("status 404")) throw error;
  }
}

// The owner removes one song. It may be one that was in Spotify before Happify.
export async function removeSong(env: Env, id: number | undefined, spotify: string | undefined): Promise<string> {
  if (!(await lock(env))) throw new Error(BUSY);
  try {
    const config: Config = (await read(env, "config")) ?? {};
    const { spotify: account, youtube } = config;
    const track = spotify ?? (id ? account?.synced?.[id]?.remoteId : undefined);
    const row = id ? await env.DB.prepare("SELECT data FROM songs WHERE id = ?").bind(id).first() : undefined;
    const listed = ((await read(env, "snapshot")) as Snapshot | undefined)?.tracks.find((t) => t.id === track);
    const song = row ? JSON.parse(row.data) : listed && { id: 0, title: listed.title, artist: listed.artists.join(", "), album: listed.album, appleUrls: {} };
    let message = "Removed.";
    // The services can list a removed song for a while: the timed check must not bring it back.
    const removed: Record<string, number> = Object.fromEntries(Object.entries<number>((await read(env, "removed")) ?? {}).filter(([, until]) => until > Date.now()));
    const skip = (key?: string) => key && (removed[key] = Date.now() + 3_600_000);

    // TIDAL does not hold the others back: if it fails, the next sync removes Happify's own song there.
    let tidalNote = "";
    const tidal = config.tidal;
    const onTidal = id ? tidal?.synced?.[id] : undefined;
    if (onTidal && tidal?.playlist) {
      try {
        await tidalRemove(await accessToken("tidal", tidal), tidal.playlist.id, new Set([onTidal.remoteId]));
        delete tidal.synced![id!];
        tidalNote = " Removed from TIDAL.";
      } catch {
        // The record stays. A song that was there before Happify has to go by hand.
        tidalNote = onTidal.added ? " TIDAL did not answer: a later sync removes it there." : " TIDAL did not answer: remove it there by hand.";
      }
      await write(env, "config", config);
    }

    // YouTube first: if it fails, the song stays listed and the owner can try again.
    if (youtube?.playlist) {
      let videos = 0;
      try {
        const token = await accessToken("youtube", youtube);
        const ours = id ? youtube.synced?.[id]?.remoteId : undefined;
        const found = (await youtubeRows(token, youtube.playlist.id)).filter((v) => v.video === ours || (song && sameSong(song, v.title, v.channel))).slice(0, 10);
        for (const v of found) {
          await removeRow(token, v.row);
          skip(v.video);
        }
        videos = found.length;
        for (const [key, value] of Object.entries(youtube.synced ?? {})) if (key === String(id) || found.some((v) => v.video === value.remoteId)) delete youtube.synced![key];
        await write(env, "config", config);
      } catch (error) {
        throw new Error(`YouTube failed, so the song is still listed. ${(error as Error).message}. If your login expired, connect YouTube again under Setup.`);
      }
      message = videos ? "Removed from YouTube." : "No matching video found in the YouTube playlist.";
    } else message = "No YouTube playlist is connected.";

    // A song added on the website that was already in Spotify goes too: the owner asked.
    if (track && account?.playlist) {
      const token = await accessToken("spotify", account);
      await write(env, "config", config);
      await removeFromSpotify(token, account.playlist.id, [track]);
      for (const [key, value] of Object.entries(account.synced ?? {})) if (value.remoteId === track) delete account.synced![key];
      await write(env, "config", config);
      await forget(env, [track]);
      message = `Removed from Spotify. ${message}`;
    }
    skip(track);
    await write(env, "removed", removed);
    if (id) await env.DB.prepare("DELETE FROM songs WHERE id = ?").bind(id).run();
    return message + tidalNote;
  } finally {
    await unlock(env);
  }
}

// Empties the website list, and on request the whole Spotify playlist.
// Works in steps: "more" asks the admin page to call again.
export async function removeAll(env: Env, playlist: boolean): Promise<{ message: string; more: boolean }> {
  if (!(await lock(env))) throw new Error(BUSY);
  try {
    const config: Config = (await read(env, "config")) ?? {};
    const { spotify, youtube, tidal } = config;
    await write(env, "pause", Date.now() + 900_000);
    if (spotify?.playlist) {
      const token = await accessToken("spotify", spotify);
      await write(env, "config", config);
      const ours = Object.values(spotify.synced ?? {}).filter((s) => s.added).map((s) => s.remoteId);
      // Local files have no ID, and Spotify does not let an app remove them this way.
      const ids = [...new Set(playlist ? await remoteIds("spotify", token, spotify.playlist.id) : ours)].filter(Boolean);
      await removeFromSpotify(token, spotify.playlist.id, ids);
      delete spotify.synced;
      delete spotify.unmatched;
      await write(env, "config", config);
      await forget(env, ids);
    }
    await env.DB.prepare("DELETE FROM songs").run();
    if (tidal?.playlist) {
      try {
        const token = await accessToken("tidal", tidal);
        const ours = new Set(Object.values(tidal.synced ?? {}).filter((s) => s.added).map((s) => s.remoteId));
        if (playlist || ours.size) {
          // Emptying goes a few pages at a time; finding our own songs may need them all.
          const { removed, more } = await tidalRemove(token, tidal.playlist.id, playlist ? undefined : ours, playlist ? 5 : 25);
          if (more && removed) return { message: "Removing from TIDAL…", more: true };
        }
        delete tidal.synced;
        delete tidal.unmatched;
        await write(env, "config", config);
      } catch (error) {
        await write(env, "config", config);
        throw new Error(`Spotify and the website are done, but TIDAL failed. ${(error as Error).message}. Try again, or connect TIDAL again under Setup.`);
      }
    }
    if (!youtube?.playlist) return { message: "Done. No YouTube playlist is connected.", more: false };
    // YouTube removes one video per request, so take a few per step.
    try {
      const token = await accessToken("youtube", youtube);
      let left: number;
      if (playlist) {
        const rows = await youtubeRows(token, youtube.playlist.id);
        for (const v of rows.slice(0, 8)) await removeRow(token, v.row);
        left = rows.length - 8;
      } else {
        const ours = Object.entries(youtube.synced ?? {}).filter(([, s]) => s.added);
        for (const [key, value] of ours.slice(0, 8)) {
          await removeRemote("youtube", token, youtube.playlist.id, value.remoteId);
          delete youtube.synced![key];
          await write(env, "config", config);
        }
        left = ours.length - 8;
      }
      if (left > 0) return { message: `Removing from YouTube, ${left} to go…`, more: true };
      delete youtube.synced;
      delete youtube.unmatched;
      await write(env, "config", config);
      return { message: "Done.", more: false };
    } catch (error) {
      throw new Error(`Spotify and the website are done, but YouTube failed. ${(error as Error).message}. Try again, or connect YouTube again under Setup.`);
    }
  } finally {
    await unlock(env);
  }
}

// Called only after the owner password was checked.
export async function setup(env: Env, url: URL, body: any): Promise<unknown> {
  const config: Config = (await read(env, "config")) ?? {};
  const action = url.pathname.split("/").pop();
  if (action === "report") return { message: (await read(env, "report")) ?? "No sync yet." };
  // "now" lets the page count down correctly even if the computer's clock is wrong.
  if (action === "limit") return { limit: (await read(env, "spotifyLimit")) ?? null, now: Date.now() };
  if (action === "status") {
    const show = (account?: Account) => ({ user: account?.user?.name, playlist: account?.playlist?.name });
    return {
      using: inUse(config),
      spotify: show(config[field(config, "spotify", 1)]),
      spotify2: show(config[field(config, "spotify", 2)]),
      youtube: show(config.youtube),
      tidal: show(config.tidal),
    };
  }
  if (action === "switch") return switchSpotify(env, body.slot === 2 ? 2 : 1);
  if (action === "apple") {
    const link = String(body.link ?? "").trim();
    if (link && !link.startsWith("https://music.apple.com/")) throw new Error("Use a music.apple.com link.");
    await write(env, "apple", link);
    return { message: "Saved." };
  }
  // Only the link is stored. An outside service (Soundiiz) keeps that playlist up to date.
  if (action === "deezer") {
    const link = String(body.link ?? "").trim();
    let host = "";
    try { const u = new URL(link); if (u.protocol === "https:") host = u.hostname; } catch {}
    if (link && !/^((www\.|link\.)?deezer\.com|deezer\.page\.link)$/.test(host)) throw new Error("Use a Deezer playlist link.");
    await write(env, "deezer", link);
    const time = String(body.time ?? "");
    await write(env, "deezerTime", /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "");
    return { message: "Saved." };
  }
  if (action === "import") return importList(env, String(body.link ?? ""));
  if (action === "sync") {
    const found = await importManual(env);
    return { message: [...found, await runSync(env, true)].join(" ") };
  }
  const target = body.target as Target;
  if (!TARGETS.includes(target)) throw new Error("Unknown service.");
  const slot = target === "spotify" && body.slot === 2 ? 2 : 1;
  if (action === "keys") {
    const clientId = String(body.clientId ?? "").trim(), clientSecret = String(body.clientSecret ?? "").trim();
    if (!clientId || (target === "youtube" && !clientSecret)) throw new Error("Fill in the keys first.");
    if (/\s/.test(clientId) || clientId.length > 128) throw new Error("That Client ID does not look right. Copy it again.");
    return locked(env, async () => {
      const config: Config = (await read(env, "config")) ?? {};
      const key = field(config, target, slot);
      const other = config[field(config, target, slot === 2 ? 1 : 2)];
      if (target === "spotify" && other?.clientId === clientId) throw new Error("That is your other app's Client ID. Each app needs its own.");
      const old = config[key];
      const account = (config[key] = old?.clientId === clientId ? old : { clientId });
      if (target === "youtube") account.clientSecret = clientSecret;
      const login = startLogin(target, account, `${url.origin}/callback/${target}`);
      await write(env, "config", config);
      await write(env, "login", { target, slot, state: login.state, verifier: login.verifier });
      return { url: login.url };
    });
  }
  if (action === "playlist") {
    return locked(env, async () => {
      const config: Config = (await read(env, "config")) ?? {};
      const key = field(config, target, slot);
      const account = config[key];
      // Saving TIDAL with an empty link takes it off the main page and stops its sync.
      if (target === "tidal" && !String(body.link ?? "").trim()) {
        if (account) { delete account.playlist; delete account.synced; delete account.unmatched; }
        await write(env, "config", config);
        return { message: "TIDAL removed. Its playlist stays as it is." };
      }
      if (!account?.user) throw new Error("Connect the account first.");
      const playlist = await verifyPlaylist(target, await accessToken(target, account), account.user.id, String(body.link ?? ""));
      if (account.playlist?.id !== playlist.id) { delete account.synced; delete account.unmatched; }
      account.playlist = playlist;
      await write(env, "config", config);
      // The website shows the app in use, so only that one changes what it shows.
      if (key === "spotify") await outdate(env);
      return { message: `Verified: ${playlist.name}` };
    });
  }
  throw new Error("Unknown action.");
}

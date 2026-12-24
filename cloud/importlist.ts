// The owner pastes a Spotify or YouTube playlist link: its songs join the Happify list.
// The normal sync then copies them to the owner's playlists, a batch at a time.
import { accessToken } from "../src/auth.ts";
import { api } from "../src/services.ts";
import { pickTrack } from "../src/match.ts";
import type { Config } from "../src/config.ts";
import { read, write, lock, unlock, list, youtubeRows } from "./owner.ts";
import { fromVideo, songId, dedup } from "./watch.ts";
import type { Env } from "./worker.ts";

export async function importList(env: Env, link: string): Promise<{ message: string }> {
  let url: URL | undefined;
  try { url = new URL(link.trim()); } catch {}
  const spotify = url?.hostname === "open.spotify.com" ? url.pathname.match(/\/playlist\/(\w+)/)?.[1] : undefined;
  const youtube = /^((www|music)\.)?youtube\.com$/.test(url?.hostname ?? "") ? url!.searchParams.get("list")?.match(/^[\w-]+$/)?.[0] : undefined;
  if (!spotify && !youtube) throw new Error("Paste a Spotify or YouTube playlist link.");
  const target = spotify ? "spotify" : "youtube";
  if (!(await lock(env))) throw new Error("The playlists are busy syncing. Wait a minute and try again.");
  try {
    const config: Config = (await read(env, "config")) ?? {};
    const account = config[target];
    if (!account?.refreshToken) throw new Error(`Connect ${spotify ? "Spotify" : "YouTube"} under Setup first.`);
    const token = await accessToken(target, account);
    await write(env, "config", config);
    const found: any[] = [];
    if (spotify) {
      let next: string | null = `https://api.spotify.com/v1/playlists/${spotify}/items?limit=50`;
      for (let n = 0; next && n < 20; n++) {
        const page: any = await api(token, next);
        for (const row of page.items ?? []) {
          const t = row.item ?? row.track;
          if (!t?.id || !t.name || (t.type && t.type !== "track")) continue;
          found.push({ key: t.id, title: t.name, artist: t.artists.map((a: any) => a.name).join(", "), album: t.album?.name ?? "", duration: t.duration_ms, artwork: t.album?.images?.[0]?.url, fixes: { spotify: `https://open.spotify.com/track/${t.id}` } });
        }
        next = page.next;
      }
    } else {
      for (const v of await youtubeRows(token, youtube!)) {
        if (!v.video || !v.channel) continue; // deleted and private videos
        found.push({ key: v.video, ...fromVideo({ id: v.video, title: v.title, channel: v.channel, artists: [], album: "" }), album: "", fixes: { youtube: `https://music.youtube.com/watch?v=${v.video}` } });
      }
    }
    // Skip songs that are already listed or already in the Spotify playlist.
    const have = new Set((await list(env)).map(dedup));
    const there = ((await read(env, "snapshot"))?.tracks ?? []).map((t: any) => ({ id: t.id || "local", name: t.title, artists: t.artists.map((name: string) => ({ name })), album: { name: t.album } }));
    const now = Date.now();
    const rows: any[] = [];
    for (const { key, ...song } of found) {
      const name = dedup(song);
      if (have.has(name) || pickTrack(song, there)) continue;
      have.add(name);
      // One millisecond apart keeps the playlist's own order.
      rows.push({ id: songId(`${target}:${key}`), dedup: name, data: { ...song, id: songId(`${target}:${key}`), appleUrls: {}, addedBy: "", addedAt: new Date(now + rows.length).toISOString() } });
    }
    // One database query for all of them, to stay within the free plan's limit.
    if (rows.length) await env.DB.prepare("INSERT OR IGNORE INTO songs (id, dedup, data, pulled) SELECT json_extract(value, '$.id'), json_extract(value, '$.dedup'), json_extract(value, '$.data'), 1 FROM json_each(?) WHERE true").bind(JSON.stringify(rows)).run();
    return { message: `${rows.length} songs imported, ${found.length - rows.length} skipped as already there. They reach your playlists over the next syncs.` };
  } finally {
    await unlock(env);
  }
}

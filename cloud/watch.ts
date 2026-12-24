// Finds songs added by hand in Spotify or YouTube and puts them on the Happify list.
// The normal sync then copies them to the other service.
import { accessToken } from "../src/auth.ts";
import { api, findRemote } from "../src/services.ts";
import { sameSong } from "../src/youtube.ts";
import { pickTrack } from "../src/match.ts";
import { TARGETS, LOCAL_TARGETS, NAMES, type Config, type Target, type LocalTarget } from "../src/config.ts";
import { read, write, lock, unlock, list, readSpotify, youtubeRows, runSync } from "./owner.ts";
import type { Env } from "./worker.ts";

// New songs taken in per run: the free Cloudflare plan allows 50 outside requests per run.
const PER_RUN = 3;

interface Item { id: string; title: string; artists: string[]; album: string; artwork?: string; addedAt?: string; channel?: string }

const asTrack = (t: Item) => ({ id: t.id, name: t.title, artists: t.artists.map((name) => ({ name })), album: { name: t.album } });
const fromSpotify = (t: any, addedAt?: string): Item =>
  ({ id: t.id, title: t.name, artists: t.artists.map((a: any) => a.name), album: t.album?.name ?? "", artwork: t.album?.images?.[0]?.url, addedAt });

async function spotifyItems(token: string, playlist: string): Promise<Item[]> {
  const items: Item[] = [];
  let url: string | null = `https://api.spotify.com/v1/playlists/${playlist}/items?limit=50`;
  for (let n = 0; url && n < 20; n++) {
    const page: any = await api(token, url);
    for (const row of page.items ?? []) {
      const t = row.item ?? row.track;
      if (t?.id && t.name) items.push(fromSpotify(t, row.added_at));
    }
    url = page.next;
  }
  return items;
}

// "Artist - Title (Official Video)" or an "Artist - Topic" upload, turned into title and artist.
export function fromVideo(v: Item) {
  const channel = v.channel!;
  if (channel.endsWith(" - Topic")) return { title: v.title, artist: channel.slice(0, -8) };
  const clean = v.title.replace(/\s*[([][^)\]]*\b(official|officiel|video|audio|lyrics?|clip|visualizer|4k|hd)\b[^)\]]*[)\]]/gi, "").trim();
  const [artist, ...rest] = clean.split(/\s+[-–—|]\s+/);
  return rest.length ? { title: rest.join(" - "), artist } : { title: clean, artist: channel.replace(/\s*(VEVO|official)$/i, "") };
}

// A number that is the same every time, and negative so it never meets an Apple song number.
export function songId(key: string) {
  let hash = 7;
  for (const c of key) hash = (hash * 131 + c.charCodeAt(0)) % 281474976710597;
  return -(hash + 1);
}
export const dedup = (s: { title: string; artist: string }) => `${s.title}|${s.artist}`.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export async function importManual(env: Env): Promise<string[]> {
  if (!(await lock(env))) return [];
  const report: string[] = [];
  try {
    // A bulk delete is running or just ran: do not bring its songs back.
    if (((await read(env, "pause")) ?? 0) > Date.now()) return [];
    const config: Config = (await read(env, "config")) ?? {};
    const removed: Record<string, number> = (await read(env, "removed")) ?? {};
    const tokens: Partial<Record<LocalTarget, string>> = {};
    const found: Record<LocalTarget, Item[]> = { spotify: [], youtube: [] };
    for (const target of LOCAL_TARGETS) {
      const account = config[target];
      if (!account?.playlist) continue;
      try {
        const token = (tokens[target] = await accessToken(target, account));
        found[target] = target === "spotify"
          ? await spotifyItems(token, account.playlist.id)
          : (await youtubeRows(token, account.playlist.id)).filter((v) => v.video && v.channel)
              .map((v) => ({ id: v.video, title: v.title, channel: v.channel, artists: [], album: "", addedAt: v.added }));
      } catch (error) {
        report.push(`Could not check ${NAMES[target]}: ${(error as Error).message}.`);
      }
    }
    await write(env, "config", config); // Spotify may have replaced the login token.

    const songs: any[] = await list(env);
    const linked = (t: Target, id: string) => Object.values(config[t]?.synced ?? {}).some((s) => s.remoteId === id);
    const isSame = (t: Target, song: any, item: Item) =>
      t === "spotify" ? !!pickTrack(song, [asTrack(item)]) : sameSong(song, item.title, item.channel!);
    // These songs were already there, so sync must never remove them from this side.
    const link = (t: Target, song: any, id: string) => {
      const synced = (config[t]!.synced ??= {});
      synced[song.id] ??= { remoteId: id, added: false };
      if (config[t]!.unmatched) config[t]!.unmatched = config[t]!.unmatched.filter((k) => k !== String(song.id));
    };

    // First tie playlist entries to songs already listed. This costs no extra requests.
    const unknown: [LocalTarget, Item][] = [];
    for (const target of LOCAL_TARGETS) {
      for (const item of found[target]) {
        if (linked(target, item.id) || removed[item.id] > Date.now()) continue;
        const known = songs.find((s) => isSame(target, s, item));
        if (known) link(target, known, item.id);
        else unknown.push([target, item]);
      }
    }

    // Then add what is really new, oldest first.
    unknown.sort((a, b) => (a[1].addedAt ?? "").localeCompare(b[1].addedAt ?? ""));
    let added = 0;
    for (const [target, item] of unknown) {
      if (added >= PER_RUN) break;
      if (linked(target, item.id)) continue;
      let track = target === "spotify" ? item : undefined;
      let song: any = track
        ? { title: track.title, artist: track.artists.join(", "), album: track.album }
        : { ...fromVideo(item), album: "" };
      if (target === "youtube" && config.spotify?.playlist && tokens.spotify) {
        const match = await findRemote("spotify", tokens.spotify, song);
        if (match) {
          // Use Spotify's own spelling of the title and artists.
          track = found.spotify.find((t) => t.id === match) ?? fromSpotify(await api(tokens.spotify, `https://api.spotify.com/v1/tracks/${match}`));
          song = { title: track.title, artist: track.artists.join(", "), album: track.album };
        }
      }
      const twin = songs.find((s) => dedup(s) === dedup(song) || (track && config.spotify?.synced?.[s.id]?.remoteId === track.id));
      if (twin) {
        link(target, twin, item.id);
        continue;
      }
      const video = target === "youtube" ? item : found.youtube.find((v) => !linked("youtube", v.id) && sameSong(song, v.title, v.channel!));
      Object.assign(song, {
        id: songId(`${target}:${item.id}`), artwork: track?.artwork, appleUrls: {},
        addedAt: item.addedAt ?? new Date().toISOString(),
        // Known links, so sync does not have to search for them.
        fixes: {
          ...(track && { spotify: `https://open.spotify.com/track/${track.id}` }),
          ...(video && { youtube: `https://music.youtube.com/watch?v=${video.id}` }),
        },
      });
      await env.DB.prepare("INSERT OR IGNORE INTO songs (id, dedup, data, pulled) VALUES (?, ?, ?, 1)").bind(song.id, dedup(song), JSON.stringify(song)).run();
      songs.push(song);
      if (video) link("youtube", song, video.id);
      if (track && found.spotify.some((t) => t.id === track.id)) link("spotify", song, track.id);
      added++;
    }
    await write(env, "config", config);
    if (added) {
      report.push(`${added} song${added === 1 ? "" : "s"} added by hand picked up.`);
      await readSpotify(env, config);
    }
  } finally {
    await unlock(env);
  }
  return report;
}

// The timed check: import, then sync only if some song still has to be sent.
export async function watch(env: Env) {
  const report = await importManual(env);
  const config: Config = (await read(env, "config")) ?? {};
  const songs: any[] = await list(env);
  const waiting = TARGETS.some((t) => config[t]?.playlist && songs.some((s) =>
    s.fixes?.[t] !== null && !config[t]!.synced?.[s.id] && !config[t]!.unmatched?.includes(String(s.id))));
  if (waiting) await runSync(env, false);
  else if (report.length) await write(env, "report", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${report.join(" ")}`);
}

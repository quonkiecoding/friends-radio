// The few Spotify and YouTube API calls that setup and sync need.
import type { Target, LocalTarget } from "./config.ts";
import type { Song } from "./search.ts";
import { pickTrack, queries } from "./match.ts";
import { candidates, pick } from "./youtube.ts";
import { TIDAL, tidalUser, tidalPlaylistId, tidalPlaylist, tidalSearch, tidalAdd, tidalRemove } from "./tidal.ts";

const SPOTIFY = "https://api.spotify.com/v1";
const YOUTUBE = "https://www.googleapis.com/youtube/v3";

// What Spotify said when it refused a request with 429. Holds no token or address.
export interface SpotifyLimit { at: number; until: number | null; retryAfter: number | null; reason: string }
let listener: ((limit: SpotifyLimit | null) => Promise<unknown>) | undefined;
let limited = true; // a saved limit may exist from before this start
export const onSpotifyLimit = (save: typeof listener) => { listener = save; };
const tell = async (limit: SpotifyLimit | null) => {
  try { await listener?.(limit); } catch {} // recording must never break a sync
};

// Only a whole number of seconds counts. Anything else means the reset time is unknown.
async function noteLimit(response: Response) {
  const header = response.headers.get("retry-after")?.trim() ?? "";
  const retryAfter = /^\d{1,9}$/.test(header) ? Number(header) : null;
  const text = await response.clone().text().catch(() => "");
  const reason = /"reason"\s*:\s*"([A-Z_]{1,40})"/.exec(text)?.[1] ?? "";
  const at = Date.now();
  limited = true;
  console.warn(`Spotify 429 ${reason || "rate limit"}. Retry-After: ${retryAfter === null ? "not provided" : `${retryAfter} seconds`}.`);
  await tell({ at, until: retryAfter === null ? null : at + retryAfter * 1000, retryAfter, reason });
}

export async function api(token: string, url: string, method = "GET", body?: unknown, wait = 1000): Promise<any> {
  const tidal = url.startsWith(`${TIDAL}/`);
  const type = tidal ? "application/vnd.api+json" : "application/json";
  // The same key on every retry, so TIDAL applies a change only once.
  const once: Record<string, string> = tidal && method !== "GET" ? { "idempotency-key": crypto.randomUUID() } : {};
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(tidal ? { accept: type } : {}), ...(body ? { "content-type": type } : {}), ...once },
      body: body ? JSON.stringify(body) : undefined,
    });
    const spotify = url.startsWith(`${SPOTIFY}/`);
    if (spotify && response.status === 429) await noteLimit(response);
    if (response.ok) {
      // A change that went through means Spotify accepts requests again.
      if (spotify && method !== "GET" && limited) { limited = false; await tell(null); }
      const text = await response.text();
      return text ? JSON.parse(text) : {};
    }
    const pause = Number(response.headers.get("retry-after")) * 1000 || wait * attempt;
    // Retry short outages and rate limits. A failed POST is only retried on 429, to avoid double adds.
    const retry = response.status === 429 || (response.status >= 500 && method !== "POST");
    if (!retry || attempt >= 3 || pause > 30_000) {
      const text = await response.text();
      const field = (name: string) => text.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`))?.[1];
      const reason = field("reason");
      const detail = `${field("message") ?? field("detail") ?? ""}${reason ? ` (${reason})` : ""}`;
      throw new Error(`Request failed with status ${response.status} ${detail}`.trim());
    }
    await new Promise((r) => setTimeout(r, pause));
  }
}

export function playlistId(target: Target, link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (target === "tidal") return tidalPlaylistId(url);
  if (target === "spotify") {
    return url.hostname === "open.spotify.com" ? (url.pathname.match(/^\/(?:intl-[\w-]+\/)?playlist\/(\w+)\/?$/)?.[1] ?? null) : null;
  }
  const id = /^(www\.|music\.)?youtube\.com$/.test(url.hostname) ? url.searchParams.get("list") : null;
  return id && /^[\w-]+$/.test(id) ? id : null;
}

export async function whoAmI(target: Target, token: string): Promise<{ id: string; name: string }> {
  if (target === "spotify") {
    const me = await api(token, `${SPOTIFY}/me`);
    return { id: me.id, name: me.display_name || me.id };
  }
  if (target === "tidal") return tidalUser(token);
  const channel = (await api(token, `${YOUTUBE}/channels?part=snippet&mine=true`)).items?.[0];
  if (!channel) throw new Error("This Google account has no YouTube channel. Create one, then connect again.");
  return { id: channel.id, name: channel.snippet.title };
}

// Checks that the playlist exists and that the logged-in owner can add to it.
export async function verifyPlaylist(target: Target, token: string, userId: string, link: string) {
  const id = playlistId(target, link);
  if (!id) throw new Error("That is not a playlist link for this service.");
  if (target === "spotify") {
    const list = await api(token, `${SPOTIFY}/playlists/${id}`);
    if (list.owner?.id !== userId && !list.collaborative) throw new Error("This playlist belongs to someone else.");
    return { id, name: String(list.name) };
  }
  if (target === "tidal") return tidalPlaylist(token, userId, id);
  const list = (await api(token, `${YOUTUBE}/playlists?part=snippet&id=${id}`)).items?.[0];
  if (!list) throw new Error("Playlist not found. Is it private on another account?");
  if (list.snippet.channelId !== userId) throw new Error("This playlist belongs to someone else.");
  return { id, name: String(list.snippet.title) };
}

// In playlist order, one entry per row, so an index here is a position in the playlist.
export async function remoteIds(target: LocalTarget, token: string, list: string): Promise<string[]> {
  const ids: string[] = [];
  if (target === "spotify") {
    let url: string | null = `${SPOTIFY}/playlists/${list}/items?limit=50`;
    while (url) {
      const page: any = await api(token, url);
      for (const row of page.items) ids.push((row.item ?? row.track)?.id ?? "");
      url = page.next;
    }
  } else {
    let next = "";
    do {
      const page = await api(token, `${YOUTUBE}/playlistItems?part=contentDetails&maxResults=50&playlistId=${list}${next}`);
      for (const row of page.items) ids.push(row.contentDetails.videoId);
      next = page.nextPageToken ? `&pageToken=${page.nextPageToken}` : "";
    } while (next);
  }
  return ids;
}

// Returns null when no result clearly matches, so a wrong song is never added.
export async function findRemote(target: Target, token: string, song: Song): Promise<string | null> {
  if (target === "tidal") return tidalSearch(token, song);
  if (target === "youtube") return pick(await candidates(token, song));
  for (const query of queries(song)) {
    const q = new URLSearchParams({ q: query, type: "track", limit: "10" });
    const id = pickTrack(song, (await api(token, `${SPOTIFY}/search?${q}`)).tracks.items);
    if (id) return id;
  }
  return null;
}

// position: zero-based; leave it out to add at the end. Returns false if the service refused
// the position and the song went to the end instead.
export async function addRemote(target: Target, token: string, list: string, id: string, position?: number): Promise<boolean> {
  if (target === "spotify") {
    await api(token, `${SPOTIFY}/playlists/${list}/items`, "POST", { uris: [`spotify:track:${id}`], position });
    return true;
  }
  // TIDAL songs only go to the end.
  if (target === "tidal") return (await tidalAdd(token, list, id), position === undefined);
  const insert = (at?: number) =>
    api(token, `${YOUTUBE}/playlistItems?part=snippet`, "POST", {
      snippet: { playlistId: list, position: at, resourceId: { kind: "youtube#video", videoId: id } },
    });
  try {
    await insert(position);
    return true;
  } catch (error) {
    // YouTube only accepts a position when the playlist is sorted manually.
    if (position === undefined || !(error as Error).message.includes("manualSortRequired")) throw error;
    await insert();
    return false;
  }
}

export async function removeRemote(target: Target, token: string, list: string, id: string) {
  if (target === "spotify") {
    return void (await api(token, `${SPOTIFY}/playlists/${list}/items`, "DELETE", { items: [{ uri: `spotify:track:${id}` }] }));
  }
  if (target === "tidal") return void (await tidalRemove(token, list, new Set([id])));
  const rows = (await api(token, `${YOUTUBE}/playlistItems?part=id&playlistId=${list}&videoId=${id}`)).items;
  for (const row of rows) await api(token, `${YOUTUBE}/playlistItems?id=${row.id}`, "DELETE");
}

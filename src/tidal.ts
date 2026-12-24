// TIDAL's official API (openapi.tidal.com, JSON:API). Used by the hosted app only.
import { api } from "./services.ts";
import { pickTrack, bareTitle, artistNames } from "./match.ts";
import type { Song } from "./search.ts";

export const TIDAL = "https://openapi.tidal.com/v2";

// The account's country decides which songs exist. Asked once per login token.
const countries = new Map<string, string>();
async function country(token: string) {
  let code = countries.get(token);
  if (!code) {
    code = String((await api(token, `${TIDAL}/users/me`)).data?.attributes?.country || "BE");
    countries.clear();
    countries.set(token, code);
  }
  return code;
}

export async function tidalUser(token: string) {
  const me = (await api(token, `${TIDAL}/users/me`)).data;
  const a = me?.attributes ?? {};
  return { id: String(me.id), name: String(a.username || a.firstName || "TIDAL account") };
}

export function tidalPlaylistId(url: URL): string | null {
  if (!/^((www|listen)\.)?tidal\.com$/.test(url.hostname)) return null;
  return url.pathname.match(/^\/(?:browse\/)?playlist\/([\w-]+)(?:\/u)?\/?$/)?.[1] ?? null;
}

export async function tidalPlaylist(token: string, userId: string, id: string) {
  const list = (await api(token, `${TIDAL}/playlists/${id}?include=owners&countryCode=${await country(token)}`)).data;
  const owners: { id: string }[] = list?.relationships?.owners?.data ?? [];
  if (owners.length && !owners.some((o) => String(o.id) === userId)) throw new Error("This playlist belongs to someone else.");
  if (list?.attributes?.accessType === "PRIVATE") throw new Error("This playlist is private, so your friends could not open it. Make it public in TIDAL, then save it again.");
  return { id, name: String(list?.attributes?.name ?? "TIDAL playlist") };
}

export async function tidalSearch(token: string, song: Song): Promise<string | null> {
  const title = bareTitle(song.title).replace(/"/g, "");
  const code = await country(token);
  // The last name is the shortest (the main artist alone), which finds the most.
  const terms = new Set([`${title} ${artistNames(song.artist).at(-1)}`, `${title} ${song.artist}`]);
  for (const term of terms) {
    const q = new URLSearchParams({ "filter[query]": term.slice(0, 256), include: "tracks.artists,tracks.albums", countryCode: code });
    const found = await api(token, `${TIDAL}/searchResults?${q}`);
    const included = new Map<string, any>((found.included ?? []).map((r: any) => [`${r.type}:${r.id}`, r]));
    const data = Array.isArray(found.data) ? found.data[0] : found.data;
    const order: any[] = data?.relationships?.tracks?.data ?? (found.included ?? []).filter((r: any) => r.type === "tracks");
    const names = (track: any, kind: string) => (track.relationships?.[kind]?.data ?? []).map((r: any) => included.get(`${kind}:${r.id}`)?.attributes);
    const tracks = order.map((r) => included.get(`tracks:${r.id}`)).filter(Boolean).map((t) => ({
      id: String(t.id),
      name: t.attributes.version ? `${t.attributes.title} (${t.attributes.version})` : String(t.attributes.title),
      artists: names(t, "artists").filter(Boolean).map((a: any) => ({ name: String(a.name) })),
      album: { name: String(names(t, "albums")[0]?.title ?? "") },
    }));
    const id = pickTrack(song, tracks);
    if (id) return id;
  }
  return null;
}

// Adds at the end. Returns false if the playlist already had the song.
export async function tidalAdd(token: string, list: string, id: string): Promise<boolean> {
  const answer = await api(token, `${TIDAL}/playlists/${list}/relationships/items`, "POST", { data: [{ id, type: "tracks" }], meta: { onDuplicates: "SKIP" } });
  const reason = answer?.meta?.skipped?.[0]?.reason;
  if (reason === "NOT_FOUND") throw new Error("Request failed with status 404 TIDAL no longer offers this track");
  return !reason;
}

// Removes the wanted tracks (all of them when "wanted" is left out). TIDAL lists about 20 per
// request, so "maxPages" keeps within the free plan's limit; "more" says some were not read.
export async function tidalRemove(token: string, list: string, wanted?: Set<string>, maxPages = 25) {
  const code = await country(token);
  const found: { id: string; type: string; meta: { itemId: string } }[] = [];
  let cursor = "", pages = 0;
  do {
    const q = new URLSearchParams({ countryCode: code, ...(cursor && { "page[cursor]": cursor }) });
    const page = await api(token, `${TIDAL}/playlists/${list}/relationships/items?${q}`);
    for (const row of page.data ?? []) if (!wanted || wanted.has(String(row.id))) found.push({ id: row.id, type: row.type, meta: { itemId: row.meta?.itemId } });
    const next = page.links?.next;
    cursor = page.links?.meta?.nextCursor ?? (next ? new URL(next, TIDAL).searchParams.get("page[cursor]") ?? "" : "");
  } while (cursor && ++pages < maxPages);
  for (let i = 0; i < found.length; i += 20) await api(token, `${TIDAL}/playlists/${list}/relationships/items`, "DELETE", { data: found.slice(i, i + 20) });
  return { removed: found.length, more: !!cursor };
}

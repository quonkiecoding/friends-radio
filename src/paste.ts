import { COUNTRIES, type Country } from "./search.ts";

export type PastedLink =
  | { service: "apple"; id: number; country: string; url: string }
  | { service: "spotify" | "youtube"; url: string };

// Returns null for anything that is not a link to a single song.
export function parseLink(text: string): PastedLink | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./, "");

  if (host === "music.apple.com") {
    const [country = "", kind] = url.pathname.split("/").slice(1);
    // Album links carry the song in ?i=, song links end with its number.
    const id = url.searchParams.get("i") ?? (kind === "song" ? url.pathname.split("/").pop() : "");
    if (!id || !/^\d+$/.test(id)) return null;
    url.search = url.searchParams.has("i") ? `?i=${id}` : "";
    return { service: "apple", id: Number(id), country: country.toUpperCase(), url: url.href };
  }
  if (host === "open.spotify.com") {
    const id = url.pathname.match(/^\/(?:intl-[\w-]+\/)?track\/(\w+)\/?$/)?.[1];
    return id ? { service: "spotify", url: `https://open.spotify.com/track/${id}` } : null;
  }
  let video: string | null | undefined;
  if (host === "youtu.be") video = url.pathname.slice(1);
  else if (host === "youtube.com" || host === "music.youtube.com" || host === "m.youtube.com") {
    video = url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/shorts\/([\w-]+)/)?.[1];
  }
  return video && /^[\w-]+$/.test(video) ? { service: "youtube", url: `https://music.youtube.com/watch?v=${video}` } : null;
}

export const isCountry = (c: string): c is Country => (COUNTRIES as readonly string[]).includes(c);

// Spotify and YouTube offer public "oEmbed" lookups that need no key.
// Spotify only gives the title; YouTube also gives the channel name.
export async function searchTerms(link: { service: "spotify" | "youtube"; url: string }): Promise<string> {
  const endpoint =
    link.service === "spotify"
      ? `https://open.spotify.com/oembed?url=${encodeURIComponent(link.url)}`
      : `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link.url.replace("music.", "www."))}`;
  const response = await fetch(endpoint);
  if (!response.ok) throw new Error(`Could not read that link (status ${response.status})`);
  const data = (await response.json()) as { title: string; author_name?: string };
  if (link.service === "spotify") return data.title;

  const title = data.title.replace(/[([][^)\]]*(official|video|audio|lyric|clip|visuali[sz]er)[^)\]]*[)\]]/gi, "").trim();
  const channel = (data.author_name ?? "").replace(/ - Topic$|VEVO$/i, "").trim();
  return title.includes(" - ") ? title.replace(" - ", " ") : `${title} ${channel}`.trim();
}

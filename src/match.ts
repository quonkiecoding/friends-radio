// Picks the Spotify track for a song. Searches widely, but accepts only the same title and artist.
import type { Song } from "./search.ts";

const norm = (text: string) => text.normalize("NFKD").toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "");

// The title without "(feat. …)", "[Remastered]" or "- Single".
export const bareTitle = (title: string) =>
  title.replace(/[([].*?[)\]]| - .*| (feat|ft)\.? .*/gi, "").trim() || title;

// Every name the artist text may stand for. A comma can separate two artists or be part
// of one name ("Tyler, The Creator"), so neighbouring parts are also tried together.
export function artistNames(artist: string): string[] {
  const parts = artist.split(/(\s*(?:,|&)\s*|\s+(?:feat\.?|ft\.?|x|and)\s+)/i); // names, separators, names…
  const names: string[] = [];
  for (let from = 0; from < parts.length; from += 2) {
    for (let to = from; to < parts.length; to += 2) names.push(parts.slice(from, to + 1).join(""));
  }
  // Longest first.
  return names.sort((a, b) => b.length - a.length);
}

const VERSION = /\b(live|cover|karaoke|instrumental|remix|sped[ -]?up|slowed|nightcore|acoustic|a ?cappella)\b/gi;

export function pickTrack(song: Song, tracks: any[]): string | null {
  const title = norm(bareTitle(song.title));
  const wanted = new Set(artistNames(song.artist).map(norm));
  const own = norm(`${song.title} ${song.album ?? ""}`);
  const good = tracks.filter(
    (t) =>
      t &&
      norm(bareTitle(t.name)) === title &&
      t.artists.some((a: any) => wanted.has(norm(a.name))) &&
      // "Live" or "Remix" is only fine when the wanted song is that version.
      (t.name.match(VERSION) ?? []).every((word: string) => own.includes(norm(word))),
  );
  const score = (t: any) =>
    (norm(t.name) === norm(song.title) ? 2 : 0) + (norm(t.album?.name ?? "") === norm(song.album ?? "") ? 1 : 0);
  return good.sort((a, b) => score(b) - score(a))[0]?.id ?? null;
}

// Most precise first; each later one casts a wider net.
export function queries(song: Song): string[] {
  const title = bareTitle(song.title).replace(/"/g, "");
  const artist = song.artist.replace(/"/g, "");
  return [...new Set([`track:"${title}" artist:"${artist}"`, `${title} ${artist}`, `${title} ${artistNames(artist).at(-1)}`, title])];
}

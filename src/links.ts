import { type Service, type Song } from "./search.ts";

export function buildLinks(song: Song): [string, string][] {
  const query = encodeURIComponent(`${song.title} ${song.artist}`);
  // One Apple Music link for all stores: a link set by hand, else Belgium, France, then US.
  const { "apple-be": be, "apple-fr": fr } = song.fixes ?? {};
  const apple = be === null && fr === null ? "not available" : (be || fr || song.appleUrls.BE || song.appleUrls.FR || song.appleUrls.US);
  const links: [Service, string][] = [["spotify", "Spotify"], ["youtube", "YouTube Music"]];
  const others = links.map(([service, name]): [string, string] => {
    const fixed = song.fixes?.[service];
    if (fixed === null) return [name, "not available"];
    if (fixed) return [name, fixed];
    const search = service === "spotify" ? "https://open.spotify.com/search/" : "https://music.youtube.com/search?q=";
    return [`${name} search`, `${search}${query}`];
  });
  return apple ? [["Apple Music", apple], ...others] : others;
}

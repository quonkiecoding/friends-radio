import { buildLinks } from "./links.ts";
import { STYLE } from "./style.ts";
import type { Entry } from "./playlist.ts";

export const thumb = (url?: string) =>
  url?.startsWith("https://") ? `<img class="thumb" src="${escape(url)}" alt="">` : "";

export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// A read-only phone page. Text buttons only, so no service logos are needed.
interface Extras {
  nav?: string;
  title?: string; // the Spotify playlist name
  cover?: string; // the Spotify playlist image
  top?: string;
  controls?: (entry: Entry) => string;
}

export function buildPage(entries: Entry[], { title, cover, nav = "", top = "", controls }: Extras = {}): string {
  const songs = entries.map((e, i) => {
    const buttons = buildLinks(e).map(([name, url]) =>
      url.startsWith("https://") ? `<a href="${escape(url)}">${escape(name)}</a>` : `<span>${escape(name)}: ${escape(url)}</span>`,
    );
    return `<li style="--i:${Math.min(i, 12)}">${thumb(e.artwork) || `<span class="noart"></span>`}<div class="meta"><h2>${escape(e.title)}</h2><p>${escape(e.artist)}</p></div><div class="links">${buttons.join("")}</div>${controls?.(e) ?? ""}</li>`;
  });
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Happify</title>
<style>${STYLE}</style>
<div class="app">
<nav><strong>Happify</strong>${nav}</nav>
<main>
${top}
<div class="hero"><div class="cover">${thumb(cover) || entries.map((e) => thumb(e.artwork)).filter(Boolean).slice(0, entries.filter((e) => e.artwork).length >= 4 ? 4 : 1).join("")}</div>
<div><h1>${escape(title || "Our playlist")}</h1><p>${entries.length} ${entries.length === 1 ? "song" : "songs"}</p></div></div>
${songs.length ? `<ul class="songs">${songs.join("\n")}</ul>` : "<p>The playlist is empty. Search for a song to add the first one.</p>"}
</main>
</div>
</html>
`;
}

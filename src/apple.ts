// Copying the Spotify playlist to Apple Music by hand: no developer key needed.
import { loadConfig, saveConfig } from "./config.ts";
import { accessToken } from "./auth.ts";
import { load } from "./playlist.ts";
import { read } from "./import.ts";
import { escape, thumb } from "./page.ts";
import { STYLE } from "./style.ts";

export async function applePage(songsFile: string, configFile: string): Promise<string> {
  let message = "";
  let rows: string[] = [];
  try {
    const config = await loadConfig(configFile);
    const account = config.spotify;
    if (!account?.playlist) throw new Error("Connect your Spotify playlist in Owner setup first.");
    const token = await accessToken("spotify", account);
    await saveConfig(configFile, config);
    const entries = await load(songsFile);
    rows = (await read("spotify", token, account.playlist.id)).map((song) => {
      const entry = entries.find((e) => account.synced?.[String(e.id)]?.remoteId === song.remoteId);
      const urls = entry?.appleUrls;
      const direct = entry?.fixes?.["apple-be"] || entry?.fixes?.["apple-fr"] || urls?.BE || urls?.FR || urls?.US;
      // Without the exact link, Apple Music's own search is opened.
      const link = direct ?? `https://music.apple.com/be/search?term=${encodeURIComponent(`${song.title} ${song.artist}`)}`;
      return `<li data-id="${escape(song.remoteId)}">${thumb(song.artwork) || `<span class="noart"></span>`}<div class="meta"><h2>${escape(song.title)}</h2><p>${escape(song.artist)}</p></div>
<div class="links"><a href="${escape(link)}" target="_blank" rel="noopener">${direct ? "Open in Apple Music" : "Search in Apple Music"}</a><label><input type="checkbox"> Added</label></div></li>`;
    });
    if (!rows.length) message = "Your Spotify playlist is empty.";
  } catch (error) {
    message = (error as Error).message;
  }
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Copy to Apple Music</title><style>${STYLE}
.songs li.done .meta, .songs li.done .thumb { opacity: .4; }</style>
<div class="app">
<nav><strong>Happify</strong><a href="/">Playlist</a><a href="/apple">Copy to Apple Music</a></nav>
<main>
<div class="hero"><div><h1>Copy to Apple Music</h1><p id="count"></p></div></div>
<section class="card"><h2>Tutorial: the whole playlist at once</h2>
<ol><li>You need an Apple Music subscription. Turn on <b>Sync Library</b> in your Music settings.</li>
<li>In your Apple Music settings, choose <b>Transfer Music from Other Music Services</b>.</li>
<li>Choose Spotify, log in and select this playlist.</li>
<li>Check the songs Apple could not match. This is a one-time copy.</li></ol></section>
<section class="card"><h2>Tutorial: new songs, one by one</h2>
<ol><li>In Apple Music, create your playlist once.</li>
<li>Below, open a song. On a search result, pick the right version.</li>
<li>Press the song's <b>…</b> menu, then <b>Add to a Playlist</b>.</li>
<li>Come back and tick <b>Added</b>. Ticks are remembered in this browser.</li></ol></section>
${message && `<p class="note">${escape(message)}</p>`}
<ul class="songs">${rows.join("\n")}</ul>
</main></div>
<script>
let done = new Set();
try { done = new Set(JSON.parse(localStorage.getItem("apple-added") || "[]")); } catch {}
const rows = [...document.querySelectorAll(".songs li")];
function count() { document.getElementById("count").textContent = rows.filter((r) => r.classList.contains("done")).length + " of " + rows.length + " added"; }
for (const row of rows) {
  const box = row.querySelector("input");
  box.checked = done.has(row.dataset.id);
  row.classList.toggle("done", box.checked);
  box.addEventListener("change", () => {
    done[box.checked ? "add" : "delete"](row.dataset.id);
    row.classList.toggle("done", box.checked);
    try { localStorage.setItem("apple-added", JSON.stringify([...done])); } catch {}
    count();
  });
}
count();
</script></html>`;
}

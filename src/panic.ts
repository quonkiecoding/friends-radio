// The owner's reset: empties the connected playlists and the local list. A backup is kept.
import { copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { loadConfig, saveConfig, LOCAL_TARGETS, NAMES, type LocalTarget } from "./config.ts";
import { accessToken } from "./auth.ts";
import { api } from "./services.ts";
import { load, save } from "./playlist.ts";
import { STYLE } from "./style.ts";

// Removes every song, also ones added by hand. Returns how many entries were removed.
async function empty(target: LocalTarget, token: string, list: string, progress: (n: number) => void) {
  const spotify = target === "spotify";
  const base = spotify ? `https://api.spotify.com/v1/playlists/${list}/items` : "https://www.googleapis.com/youtube/v3/playlistItems";
  const rows: string[] = []; // Spotify track URIs, or YouTube playlist row IDs
  // Read everything first: deleting while paging would skip songs.
  if (spotify) {
    let url: string | null = `${base}?limit=50`;
    while (url) {
      const page: any = await api(token, url);
      for (const row of page.items) rows.push((row.item ?? row.track)?.uri ?? "");
      url = page.next;
    }
    const uris = [...new Set(rows.filter(Boolean))];
    for (let i = 0; i < uris.length; i += 100) {
      const batch = uris.slice(i, i + 100);
      await api(token, base, "DELETE", { items: batch.map((uri) => ({ uri })) });
      progress(rows.filter((r) => batch.includes(r)).length);
    }
  } else {
    let next = "";
    do {
      const page: any = await api(token, `${base}?part=id&maxResults=50&playlistId=${list}${next}`);
      for (const row of page.items) rows.push(row.id);
      next = page.nextPageToken ? `&pageToken=${page.nextPageToken}` : "";
    } while (next);
    for (const id of rows) {
      await api(token, `${base}?id=${id}`, "DELETE");
      progress(1);
    }
  }
}

export async function panic(songsFile: string, configFile: string): Promise<string> {
  const report: string[] = [];
  // The local list goes first, so that a later sync cannot put the songs back.
  if ((await load(songsFile)).length) {
    const backup = `songs.backup-${Date.now()}.json`;
    await copyFile(songsFile, join(dirname(songsFile), backup));
    await save(songsFile, []);
    report.push(`Your list is empty (backup: ${backup}).`);
  }
  const config = await loadConfig(configFile);
  for (const target of LOCAL_TARGETS) {
    const account = config[target];
    if (!account?.playlist) continue;
    let removed = 0;
    try {
      const token = await accessToken(target, account);
      await saveConfig(configFile, config);
      await empty(target, token, account.playlist.id, (n) => (removed += n));
      delete account.synced;
      delete account.unmatched;
      await saveConfig(configFile, config);
      report.push(`${NAMES[target]}: ${removed} removed.`);
    } catch (error) {
      report.push(`${NAMES[target]}: stopped after ${removed} removed. ${(error as Error).message}. Press the panic button again later.`);
    }
  }
  return report.join(" ") || "There was nothing to reset.";
}

export const panicPage = (token: string, seconds: number, askPassword = false) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reset Happify</title><style>${STYLE}</style>
<header><h1>Delete all songs?</h1></header>
<section class="card">
<p>This removes <b>every song</b> from your connected Spotify and YouTube playlists, including ones you added by hand, and empties the list here. A backup of the list is saved. The playlists themselves stay.</p>
<form method="post" action="/panic"><input type="hidden" name="token" value="${token}">
${askPassword ? `<input type="password" name="password" placeholder="Your password" required>` : ""}
<button class="danger" id="go" disabled>Wait ${seconds} s</button> <a href="/">Cancel</a></form>
<noscript><p>Turn on JavaScript to confirm.</p></noscript>
</section>
<script>
const go = document.getElementById("go");
let left = ${seconds};
const timer = setInterval(() => {
  left -= 1;
  go.textContent = left > 0 ? "Wait " + left + " s" : "Yes, delete everything";
  if (left <= 0) { clearInterval(timer); go.disabled = false; }
}, 1000);
go.form.addEventListener("submit", () => setTimeout(() => { go.disabled = true; go.textContent = "Deleting…"; }));
</script></html>`;

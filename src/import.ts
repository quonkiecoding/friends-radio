// Shows in the app what is already in the owner's playlists. It only reads them.
import { loadConfig, saveConfig, LOCAL_TARGETS, NAMES, type LocalTarget } from "./config.ts";
import { accessToken } from "./auth.ts";
import { api } from "./services.ts";
import { load, save, type Entry } from "./playlist.ts";
import { artistNames, bareTitle } from "./match.ts";

interface Found {
  remoteId: string;
  title: string;
  artist: string;
  album: string;
  artwork?: string;
}

export async function read(target: LocalTarget, token: string, list: string): Promise<Found[]> {
  const found: Found[] = [];
  if (target === "spotify") {
    let url: string | null = `https://api.spotify.com/v1/playlists/${list}/items?limit=50`;
    while (url) {
      const page: any = await api(token, url);
      for (const row of page.items) {
        const t = row.item ?? row.track;
        if (!t?.id || (t.type && t.type !== "track")) continue; // local files and podcasts
        found.push({ remoteId: t.id, title: t.name, artist: t.artists.map((a: any) => a.name).join(", "), album: t.album?.name ?? "", artwork: t.album?.images?.[0]?.url });
      }
      url = page.next;
    }
  } else {
    let next = "";
    do {
      const page: any = await api(token, `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${list}${next}`);
      for (const { snippet: s } of page.items) {
        const channel: string | undefined = s.videoOwnerChannelTitle; // missing for deleted and private videos
        if (!channel) continue;
        let title: string = s.title.replace(/\s*[([][^)\]]*(official|video|audio|lyric|clip|visuali[sz]er)[^)\]]*[)\]]/gi, "").trim();
        let artist = channel.replace(/ - Topic$|VEVO$/i, "").trim();
        // Auto-generated tracks have a clean title. Others are often "Artist - Title".
        const split = channel.endsWith(" - Topic") ? null : title.match(/^(.+?) [-–] (.+)$/);
        if (split) [, artist, title] = split;
        found.push({ remoteId: s.resourceId.videoId, title, artist, album: "", artwork: s.thumbnails?.medium?.url });
      }
      next = page.nextPageToken ? `&pageToken=${page.nextPageToken}` : "";
    } while (next);
  }
  return found;
}

const plain = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const version = (title: string) => (title.match(/\b(live|remix|acoustic|instrumental|cover|karaoke)\b/gi) ?? []).join().toLowerCase();

function same(a: { title: string; artist: string }, b: { title: string; artist: string }) {
  const names = new Set(artistNames(a.artist).map(plain));
  return plain(bareTitle(a.title)) === plain(bareTitle(b.title)) && version(a.title) === version(b.title) && artistNames(b.artist).some((n) => names.has(plain(n)));
}

export async function importPlaylists(songsFile: string, configFile: string): Promise<string> {
  const entries = await load(songsFile);
  const config = await loadConfig(configFile);
  const report: string[] = [];

  for (const target of LOCAL_TARGETS) {
    const account = config[target];
    if (!account?.playlist) continue;
    try {
      const token = await accessToken(target, account);
      await saveConfig(configFile, config);
      const rows = await read(target, token, account.playlist.id);
      const synced = (account.synced ??= {});
      let added = 0;
      for (const row of rows) {
        if (Object.values(synced).some((s) => s.remoteId === row.remoteId)) continue;
        let entry: Entry | undefined = entries.find((e) => same(e, row));
        if (!entry) {
          // Negative IDs cannot clash with Apple's track IDs.
          const id = Math.min(0, ...entries.map((e) => e.id)) - 1;
          const { remoteId, artwork, ...song } = row;
          entry = { ...song, id, artwork, appleUrls: {}, addedBy: "", addedAt: new Date().toISOString() };
          entries.push(entry);
          added++;
        }
        if (synced[String(entry.id)] || entry.fixes?.[target] === null) continue;
        const link = target === "spotify" ? `https://open.spotify.com/track/${row.remoteId}` : `https://music.youtube.com/watch?v=${row.remoteId}`;
        entry.fixes = { [target]: link, ...entry.fixes };
        // added: false means sync never removes it from the playlist.
        if (entry.fixes[target] === link) synced[String(entry.id)] = { remoteId: row.remoteId, added: false };
      }
      await save(songsFile, entries);
      await saveConfig(configFile, config);
      report.push(`${NAMES[target]}: ${rows.length} found, ${added} new in the app.`);
    } catch (error) {
      report.push(`${NAMES[target]}: import failed. ${(error as Error).message}`);
    }
  }

  // Imported songs are only copied to the other service when "Sync playlists now" is pressed.
  for (const target of LOCAL_TARGETS) {
    const account = config[target];
    if (!account?.playlist) continue;
    const waiting = entries.filter((e) => e.id < 0 && !account.synced?.[String(e.id)]).map((e) => String(e.id));
    account.unmatched = [...new Set([...(account.unmatched ?? []), ...waiting])];
  }
  await saveConfig(configFile, config);
  return report.join(" ") || "Connect a playlist first, in Owner setup.";
}

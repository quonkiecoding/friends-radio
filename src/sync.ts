// One-way sync: the Happify list is copied to the owner's playlists, in the same order.
// Songs already there are never moved: only a song being added gets a position.
import { loadConfig, saveConfig, TARGETS, NAMES, type Target } from "./config.ts";
import { accessToken } from "./auth.ts";
import { remoteIds, findRemote, addRemote, removeRemote } from "./services.ts";
import { load } from "./playlist.ts";
import { tidalAdd } from "./tidal.ts";

// New TIDAL songs per run. Each needs its own search, and the free plan limits requests per run.
const TIDAL_PER_RUN = 5;

const idFromLink = (target: Target, link: string) =>
  target !== "youtube" ? link.split("/track/")[1] : (new URL(link).searchParams.get("v") ?? undefined);

// Used after add, remove and fix. Never throws: the local change is already saved.
export async function autoSync(songsFile: string, configFile: string): Promise<string[]> {
  try {
    const config = await loadConfig(configFile);
    if (!TARGETS.some((t) => config[t]?.playlist)) return [];
    return await sync(songsFile, configFile, false);
  } catch (error) {
    return [`Sync failed: ${(error as Error).message}. Your change is saved.`];
  }
}

const files = { load, loadConfig, saveConfig, append: false };

// retryUnmatched: search again for songs that had no sure match before (manual sync).
export async function sync(songsFile: string, configFile: string, retryUnmatched = true, store = files): Promise<string[]> {
  const entries = await store.load(songsFile);
  const config = await store.loadConfig(configFile);
  const report: string[] = [];

  for (const target of TARGETS) {
    const account = config[target];
    if (!account?.playlist) continue;
    const name = NAMES[target];
    let added = 0;
    let removed = 0;
    let tried = 0;
    let later = false;
    try {
      const token = await accessToken(target, account);
      await store.saveConfig(configFile, config);
      const list = account.playlist.id;
      const synced = (account.synced ??= {});
      // TIDAL lists only about 20 songs per request, so Happify trusts its own record there
      // and lets TIDAL skip doubles.
      let remote = target === "tidal" ? Object.values(synced).map((s) => s.remoteId) : await remoteIds(target, token, list);
      const drop = async (key: string) => {
        const { remoteId, added: ours } = synced[key];
        // Songs that were in the playlist before the bot are left alone.
        if (ours && remote.includes(remoteId)) {
          await removeRemote(target, token, list, remoteId);
          remote = remote.filter((id) => id !== remoteId);
          removed++;
        }
        delete synced[key];
        await store.saveConfig(configFile, config);
      };

      const unmatched = new Set(retryUnmatched ? [] : account.unmatched);
      const wanted = new Set(entries.map((e) => String(e.id)));
      for (const key of Object.keys(synced)) if (!wanted.has(key)) await drop(key);

      // Where a song belongs. undefined means the end.
      const placeFor = (index: number) => {
        const where = (song: (typeof entries)[number]) => {
          const id = synced[String(song.id)]?.remoteId;
          return id ? remote.indexOf(id) : -1;
        };
        const later = entries.slice(index + 1).map(where).find((at) => at >= 0);
        if (later === undefined) return undefined;
        const earlier = entries.slice(0, index).map(where).filter((at) => at >= 0).pop();
        return earlier === undefined ? later : earlier + 1;
      };

      for (const [index, song] of entries.entries()) {
        const key = String(song.id);
        const fix = song.fixes?.[target];
        if (fix === null) {
          if (synced[key]) await drop(key);
          continue;
        }
        const fixed = fix ? idFromLink(target, fix) : undefined;
        const known = synced[key];
        let slot: number | undefined; // where the replaced video or track was
        if (known && fixed && known.remoteId !== fixed) {
          const at = remote.indexOf(known.remoteId);
          await drop(key);
          if (at >= 0 && !remote.includes(known.remoteId)) slot = at;
        } else if (known && remote.includes(known.remoteId)) continue;
        // A song skipped before stays skipped until its link is set or sync is run by hand.
        if (!fixed && !known && unmatched.has(key)) continue;
        if (target === "tidal" && tried++ >= TIDAL_PER_RUN) { later = true; break; }
        try {
          // Reuse an earlier match: searching costs quota.
          const id = fixed ?? known?.remoteId ?? (await findRemote(target, token, song));
          if (!id) {
            account.unmatched = [...new Set([...(account.unmatched ?? []), key])];
            await store.saveConfig(configFile, config);
            report.push(`${name}: no sure match for "${song.title}" by ${song.artist}. Set its link with "Fix or remove".`);
            continue;
          }
          let present = remote.includes(id);
          if (!present && target === "tidal") {
            present = !(await tidalAdd(token, list, id));
            remote.push(id);
            if (!present) added++;
          } else if (!present) {
            // The slot after the last song is the end, which needs no position.
            const wantedAt = store.append ? undefined : slot ?? placeFor(index);
            const position = wantedAt !== undefined && wantedAt < remote.length ? wantedAt : undefined;
            if (await addRemote(target, token, list, id, position)) remote.splice(position ?? remote.length, 0, id);
            else {
              remote.push(id);
              report.push(`${name}: \"${song.title}\" went to the end. Set the playlist's ordering to Manual to keep the order.`);
            }
            added++;
          }
          account.unmatched = account.unmatched?.filter((k) => k !== key);
          synced[key] = { remoteId: id, added: !present };
          await store.saveConfig(configFile, config);
        } catch (error) {
          // A refusal about this one song must not hold back the others. Anything else (login, quota) stops.
          const message = (error as Error).message;
          if (!/status (400|404|409)/.test(message)) throw error;
          report.push(`${name}: could not add "${song.title}" by ${song.artist}. ${message}.`);
        }
      }
      report.push(`${name}: ${added} added, ${removed} removed.${later ? " More songs follow at the next check." : ""}`);
    } catch (error) {
      report.push(`${name}: stopped after ${added} added, ${removed} removed. ${(error as Error).message}. Run sync again later.`);
    }
  }
  return report.length ? report : ["Nothing to sync yet. Finish the setup first."];
}

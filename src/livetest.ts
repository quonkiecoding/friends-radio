// Read-only check against the real services: nothing in any playlist is changed.
import { loadConfig, saveConfig, LOCAL_TARGETS, NAMES } from "./config.ts";
import { accessToken } from "./auth.ts";
import { whoAmI, verifyPlaylist, remoteIds, findRemote } from "./services.ts";

export async function liveTest(configFile: string): Promise<string[]> {
  const config = await loadConfig(configFile);
  const report: string[] = [];
  for (const target of LOCAL_TARGETS) {
    const account = config[target];
    if (!account?.refreshToken) continue;
    let step = "login";
    const ok = (text: string) => report.push(`${NAMES[target]} OK: ${text}.`);
    try {
      const token = await accessToken(target, account);
      await saveConfig(configFile, config);
      const user = await whoAmI(target, token);
      ok(`logged in as ${user.name}`);
      if (!account.playlist) {
        report.push(`${NAMES[target]}: no playlist saved yet.`);
        continue;
      }
      step = "playlist";
      const { id } = account.playlist;
      const link = target === "spotify" ? `https://open.spotify.com/playlist/${id}` : `https://www.youtube.com/playlist?list=${id}`;
      const playlist = await verifyPlaylist(target, token, user.id, link);
      ok(`playlist "${playlist.name}" has ${(await remoteIds(target, token, id)).length} songs`);
      step = "search";
      const song = { id: 0, title: "Alors on danse", artist: "Stromae", album: "", appleUrls: {} };
      ok((await findRemote(target, token, song)) ? "search finds songs" : "search works, but found no sure match for the test song");
    } catch (error) {
      report.push(`${NAMES[target]} FAILED at ${step}: ${(error as Error).message}`);
    }
  }
  return report.length ? report : ["Nobody is logged in yet."];
}

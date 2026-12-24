import { readFile, writeFile, rename } from "node:fs/promises";

export type Target = "spotify" | "youtube" | "tidal";
export const TARGETS: Target[] = ["spotify", "youtube", "tidal"];
// The older local app knows these two only. Songs added by hand are also read from these two only.
export type LocalTarget = Exclude<Target, "tidal">;
export const LOCAL_TARGETS: LocalTarget[] = ["spotify", "youtube"];
export const NAMES: Record<Target, string> = { spotify: "Spotify", youtube: "YouTube", tidal: "TIDAL" };

export interface Account {
  clientId: string;
  clientSecret?: string; // Google desktop apps need one, Spotify (PKCE) does not.
  refreshToken?: string;
  user?: { id: string; name: string; picture?: string };
  playlist?: { id: string; name: string };
  // Songs already in the remote playlist, by song ID. Only "added" ones may be removed by sync.
  synced?: Record<string, { remoteId: string; added: boolean }>;
  // Songs without a sure match. Automatic sync skips them, because searching costs quota.
  unmatched?: string[];
}

// spotify is always the app in use. The other one (hosted only, experimental) waits in otherSpotify,
// and spotifySlot says which of the two numbered apps is in use (1 when left out).
export type Config = Partial<Record<Target, Account>> & { otherSpotify?: Account; spotifySlot?: 1 | 2 };

// Holds login tokens: Git ignores it. A damaged file throws, so it is never overwritten.
export async function loadConfig(file: string): Promise<Config> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Config;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function saveConfig(file: string, config: Config) {
  await writeFile(`${file}.tmp`, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

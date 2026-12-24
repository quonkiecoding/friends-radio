// Copies songs that friends added online into songs.json.
import { load, save, addSong } from "./playlist.ts";

const { HAPPIFY_URL, OWNER_KEY } = process.env;
if (!HAPPIFY_URL || !OWNER_KEY) throw new Error("Set HAPPIFY_URL and OWNER_KEY first (see cloud/HOSTING.md).");
const call = async (body?: number[]) => {
  const response = await fetch(new URL("/api/owner", HAPPIFY_URL), { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${encodeURIComponent(OWNER_KEY)}` }, body: body && JSON.stringify(body) });
  if (!response.ok) throw new Error(`Pull failed with status ${response.status}`);
  return response.json() as Promise<any>;
};

const fresh = await call();
let entries = await load("songs.json");
let added = 0;
for (const song of fresh) {
  const updated = addSong(entries, song, song.addedBy);
  if (updated) { entries = updated; added++; }
}
await save("songs.json", entries);
// Marked only after saving, 40 at a time (D1 free plan: 50 queries per request).
for (let i = 0; i < fresh.length; i += 40) await call(fresh.slice(i, i + 40).map((s: any) => s.id));
console.log(`${added} new songs. Run "npm run sync" to send them to your playlists.`);

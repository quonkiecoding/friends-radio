import { pickTrack } from "../src/match.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, pick } from "../src/youtube.ts";

const item = (videoId: string, title: string, channelTitle: string) => ({ id: { videoId }, snippet: { title, channelTitle } });
const song = { id: 1, title: "Don't Stop (feat. B)", artist: "A & B", album: "", appleUrls: {} };

test("prefers the auto-generated track over lyric and official videos", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [item("lyr", "A - Don&#39;t Stop (Lyrics)", "Words"), item("mv", "A - Don't Stop (Official Video)", "AVEVO"), item("topic", "Don&#39;t Stop", "A - Topic")] }),
  );
  assert.equal(pick(await candidates("t", song)), "topic");
});

test("never picks a lyric or live video", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [item("lyr", "A - Don't Stop (Lyrics)", "Words"), item("live", "Don't Stop (Live)", "A - Topic")] }),
  );
  assert.equal(pick(await candidates("t", song)), null);
});

test("matches artists with a comma in their name and skips other versions", () => {
  const song = { id: 1, title: "Noid", artist: "Tyler, The Creator", album: "CHROMAKOPIA", appleUrls: {} };
  const track = (id: string, name: string, artist: string) => ({ id, name, artists: [{ name: artist }] });
  assert.equal(pickTrack(song, [track("a", "Noid", "Tyler, The Creator")]), "a");
  assert.equal(pickTrack(song, [track("b", "Noid - Live", "Tyler, The Creator"), track("c", "Noid", "Someone Else")]), null);
  assert.equal(pickTrack({ ...song, artist: "Stromae & Pomme" }, [track("d", "Noid", "Pomme")]), "d");
});

test("falls back to the exact title when the artist has no video", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [item("near", "Don't Stop Me Now", "Z"), item("exact", "Don't Stop", "Z")] }),
  );
  assert.equal(pick(await candidates("t", song)), "exact");
});

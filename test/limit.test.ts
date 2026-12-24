import test from "node:test";
import assert from "node:assert/strict";
import { api, onSpotifyLimit, type SpotifyLimit } from "../src/services.ts";

test("Spotify 429: Retry-After is kept, a missing one stays unknown, no token is logged", async (t) => {
  const seen: (SpotifyLimit | null)[] = [], logs: string[] = [];
  onSpotifyLimit(async (limit) => void seen.push(limit));
  t.after(() => onSpotifyLimit(undefined));
  t.mock.method(console, "warn", (line: string) => logs.push(line));
  let headers: Record<string, string> = { "retry-after": "3600" };
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: { status: 429, reason: "QUOTA_EXCEEDED" } }, { status: 429, headers }));
  const call = () => assert.rejects(api("secret-token", "https://api.spotify.com/v1/me", "GET", undefined, 0), /429/);
  await call();
  assert.equal(seen[0]!.retryAfter, 3600);
  assert.equal(seen[0]!.until! - seen[0]!.at, 3_600_000);
  seen.length = 0;
  headers = {};
  await call();
  assert.ok(seen.length && seen.every((l) => l!.until === null && l!.retryAfter === null));
  assert.doesNotMatch(logs.join() + JSON.stringify(seen), /secret-token/);
});

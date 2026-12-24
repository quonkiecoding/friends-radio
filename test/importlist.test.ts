import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { importList } from "../cloud/importlist.ts";

test("imports a playlist once", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE songs (id INTEGER PRIMARY KEY, dedup TEXT UNIQUE, data TEXT, pulled INTEGER); CREATE TABLE hits (k TEXT PRIMARY KEY, n INTEGER, until INTEGER); CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT)");
  db.prepare("INSERT INTO settings VALUES ('config', ?)").run(JSON.stringify({ spotify: { clientId: "x", refreshToken: "r" } }));
  const env: any = { DB: { prepare: (sql: string) => { let v: any[] = []; const s = { bind: (...a: any[]) => ((v = a), s), first: async () => db.prepare(sql).get(...v), all: async () => ({ results: db.prepare(sql).all(...v) }), run: async () => db.prepare(sql).run(...v) }; return s; } } };
  const real = fetch;
  globalThis.fetch = (async (url: any) => Response.json(String(url).includes("/token") ? { access_token: "a" } : { items: [{ item: { id: "abc", name: "Song", artists: [{ name: "Band" }] } }], next: null })) as typeof fetch;
  try {
    const link = "https://open.spotify.com/playlist/123";
    assert.match((await importList(env, link)).message, /^1 songs imported, 0 skipped/);
    assert.match((await importList(env, link)).message, /^0 songs imported, 1 skipped/);
    await assert.rejects(importList(env, "https://example.com"), /playlist link/);
  } finally { globalThis.fetch = real; }
});

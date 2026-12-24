import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/server.ts";

test("the website needs the owner's strong password", async () => {
  const dir = await mkdtemp(join(tmpdir(), "login-"));
  const server = createApp(join(dir, "songs.json"), join(dir, "config.json"), 0).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, body?: Record<string, string>, cookie = "") =>
    fetch(base + path, { method: body ? "POST" : "GET", body: body && new URLSearchParams(body), headers: { cookie }, redirect: "manual" });
  try {
    for (const path of ["/", "/setup", "/panic"]) assert.equal((await call(path)).headers.get("location"), "/login");
    assert.equal((await call("/login", { password: "weak", again: "weak" })).status, 401);
    const good = "Correct-Horse-42";
    const made = await call("/login", { password: good, again: good });
    assert.equal(made.status, 303);
    assert.ok(!(await readFile(join(dir, "owner.json"), "utf8")).includes(good));
    const cookie = made.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await call("/setup", undefined, cookie)).status, 200);
    assert.equal((await call("/panic", { token: "x", password: "nope" }, cookie)).status, 401);
    assert.equal((await call("/login", { password: "Another-Pass-99", again: "Another-Pass-99" })).status, 401);
    await call("/logout", {}, cookie);
    assert.equal((await call("/", undefined, cookie)).status, 303);
  } finally {
    server.close();
  }
});

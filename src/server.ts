import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { exec } from "node:child_process";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { lookupSong, searchSongs, type Song } from "./search.ts";
import { parseLink, searchTerms, isCountry } from "./paste.ts";
import { load, save, addSong, removeSong, fixLink } from "./playlist.ts";
import { buildPage, escape, thumb } from "./page.ts";
import { importPlaylists } from "./import.ts";
import { applePage } from "./apple.ts";
import { panic, panicPage } from "./panic.ts";
import { SPOTLIGHT } from "./live.ts";
import { createSetup } from "./setup.ts";
import { sync, autoSync } from "./sync.ts";
import { createLogin } from "./login.ts";
import { liveTest } from "./livetest.ts";
import { api } from "./services.ts";
import { accessToken } from "./auth.ts";
import { loadConfig, saveConfig } from "./config.ts";

async function find(query: string, artist: string): Promise<Song[]> {
  const link = parseLink(query);
  if (!link) {
    if (/^https?:\/\//i.test(query)) throw new Error("That link is not supported. Use a link to one song.");
    return query ? searchSongs(`${query} ${artist}`.trim()) : [];
  }
  if (link.service === "apple") {
    const song = await lookupSong(link.id);
    if (song && isCountry(link.country)) song.appleUrls[link.country] ??= link.url;
    return song ? [song] : [];
  }
  const words = `${await searchTerms(link)} ${artist}`.trim();
  return (await searchSongs(words)).map((s) => ({ ...s, fixes: { [link.service]: link.url } }));
}

async function readForm(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) throw new Error("Request too large");
  }
  return new URLSearchParams(body);
}

export function createApp(file: string, configFile = "config.json", panicDelay = 10_000, locked = true) {
  const login = createLogin(join(dirname(configFile), "owner.json"));
  // The one pending panic confirmation. It works once, after the delay, for five minutes.
  let pending: { token: string; since: number } | undefined;
  const setup = createSetup(configFile);
  // Songs from recent searches, so the browser only has to send back an ID.
  const found = new Map<string, Song>();
  let nextId = 0;
  // Changes to the playlist run one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (job: () => Promise<string>) => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  // The Spotify playlist image, asked for at most every five minutes and after each change.
  let cover: { url: string; name: string; until: number } | undefined;
  const spotifyCover = () =>
    inTurn(async () => {
      if (cover && cover.until > Date.now()) return JSON.stringify(cover);
      let url = "";
      let name = "";
      try {
        const config = await loadConfig(configFile);
        const account = config.spotify;
        if (account?.playlist) {
          name = account.playlist.name; // shown if Spotify cannot be reached
          const token = await accessToken("spotify", account);
          await saveConfig(configFile, config);
          const list = await api(token, `https://api.spotify.com/v1/playlists/${account.playlist.id}`);
          url = list.images?.[0]?.url ?? "";
          name = list.name || name;
        }
      } catch {
        // No image is no reason to fail the page: the album covers are shown instead.
      }
      cover = { url, name, until: Date.now() + 300_000 };
      return JSON.stringify(cover);
    });

  async function page(message = "", results = "") {
    const spotify = JSON.parse(await spotifyCover());
    return buildPage(await load(file), {
      cover: spotify.url,
      title: spotify.name,
      nav: `<a href="/">Playlist</a><form method="post" action="/sync"><button>Sync playlists now<small>Sends songs to your playlists</small></button></form><form method="post" action="/import"><button>Import from playlists<small>Shows songs already in them</small></button></form><a href="/apple">Copy to Apple Music</a><a href="/setup">Owner setup</a><a class="danger" href="/panic">Panic button</a>${locked ? `<form method="post" action="/logout"><button>Log out</button></form>` : ""}`,
      top: `${message && `<p class="note">${escape(message)}</p>`}${SPOTLIGHT}${results}`,
      controls: (e) => `<details><summary>Fix or remove</summary>
<form method="post" action="/fix"><input type="hidden" name="id" value="${e.id}">
<select name="service"><option>apple</option><option>spotify</option><option>youtube</option></select>
<input name="value" required placeholder="link, none or auto"><button>Fix</button></form>
<form method="post" action="/remove"><input type="hidden" name="id" value="${e.id}"><button>Remove song</button></form></details>`,
    });
  }

  async function change(path: string, form: URLSearchParams): Promise<string> {
    const entries = await load(file);
    if (path === "/add") {
      const song = found.get(form.get("key") ?? "");
      if (!song) return "That search has expired. Search again.";
      const updated = addSong(entries, song, "");
      if (!updated) return "That song is already in the playlist.";
      await save(file, updated);
      return "Added!";
    }
    const position = entries.findIndex((e) => String(e.id) === form.get("id")) + 1;
    const updated =
      path === "/remove"
        ? removeSong(entries, position)
        : fixLink(entries, position, form.get("service") ?? "", form.get("value")?.trim() ?? "");
    if (!updated) return "That did not work. Check the link and the service.";
    await save(file, updated);
    return path === "/remove" ? "Removed." : "Updated.";
  }

  return createServer(async (request, response) => {
    const send = (status: number, html: string) => {
      response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
    };
    try {
      // Only answer this computer, and refuse changes sent by other websites.
      const host = request.headers.host ?? "";
      const origin = request.headers.origin;
      if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return send(403, "Forbidden");
      if (request.method === "POST" && origin && origin !== `http://${host}`) return send(403, "Forbidden");

      const url = new URL(request.url ?? "/", `http://${host}`);
      const redirect = (location: string, cookie?: string) => {
        response.writeHead(303, { location, ...(cookie ? { "set-cookie": cookie } : {}) });
        response.end();
      };
      if (locked && url.pathname === "/login") {
        if (request.method !== "POST") return send(200, await login.page());
        const form = await readForm(request);
        const password = form.get("password") ?? "";
        const first = await login.isNew();
        const problem = first ? await login.create(password, form.get("again") ?? "") : await login.check(password);
        return problem ? send(401, await login.page(problem)) : redirect(first ? "/setup" : "/", login.start());
      }
      // Everything else needs the owner. The Spotify or Google redirect arrives without the cookie.
      const owner = !locked || login.loggedIn(request);
      if (!owner && !url.pathname.startsWith("/callback/")) return redirect("/login");
      if (request.method === "POST" && url.pathname === "/logout") {
        login.logout(request);
        return redirect("/login");
      }
      if (request.method === "GET" && url.pathname === "/") return send(200, await page());
      if (request.method === "GET" && url.pathname === "/setup") return send(200, await setup.page(host));
      if (request.method === "GET" && url.pathname.startsWith("/callback/")) {
        const message = await inTurn(() => setup.callback(url.searchParams));
        if (!owner) return send(200, `<p>Login step finished. <a href="/">Back to Happify</a></p>`);
        return send(200, await setup.page(host, message));
      }
      if (request.method === "POST" && url.pathname === "/setup/keys") {
        const form = await readForm(request);
        try {
          const location = await inTurn(() => setup.saveKeys(host, form));
          response.writeHead(303, { location });
          return response.end();
        } catch (error) {
          return send(400, await setup.page(host, (error as Error).message));
        }
      }
      if (request.method === "POST" && url.pathname === "/setup/playlist") {
        const form = await readForm(request);
        const message = await inTurn(async () => {
          const saved = await setup.savePlaylist(form);
          // First-time setup: show what the playlist already holds.
          return saved.includes("Verified") ? `${saved} ${await importPlaylists(file, configFile)}` : saved;
        });
        cover = undefined;
        return send(200, await setup.page(host, message));
      }
      if (request.method === "POST" && url.pathname === "/setup/test") {
        const message = await inTurn(async () => (await liveTest(configFile)).join(" "));
        return send(200, await setup.page(host, message));
      }
      if (request.method === "GET" && url.pathname === "/apple") {
        return send(200, await inTurn(() => applePage(file, configFile)));
      }
      if (request.method === "GET" && url.pathname === "/panic") {
        pending = { token: randomUUID(), since: Date.now() };
        return send(200, panicPage(pending.token, Math.ceil(panicDelay / 1000), locked));
      }
      if (request.method === "POST" && url.pathname === "/panic") {
        const form = await readForm(request);
        const token = form.get("token");
        // Asked again, in case the owner left the page open.
        const problem = locked ? await login.check(form.get("password") ?? "") : "";
        if (problem) return send(401, await page(`Nothing was deleted. ${problem}`));
        const age = pending && pending.token === token ? Date.now() - pending.since : -1;
        if (age < panicDelay || age > panicDelay + 300_000) {
          return send(400, await page("Nothing was deleted. Open the panic button again and wait for the countdown."));
        }
        pending = undefined;
        const message = await inTurn(() => panic(file, configFile));
        cover = undefined;
        return send(200, await page(message));
      }
      if (request.method === "POST" && url.pathname === "/import") {
        const message = await inTurn(() => importPlaylists(file, configFile));
        cover = undefined;
        return send(200, await page(message));
      }
      if (request.method === "POST" && url.pathname === "/sync") {
        const message = await inTurn(async () => (await sync(file, configFile)).join(" "));
        cover = undefined;
        return send(200, await page(message));
      }
      if (request.method === "GET" && url.pathname === "/suggest") {
        const json = (status: number, data: unknown) => {
          response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
          response.end(JSON.stringify(data));
        };
        try {
          const songs = await find(url.searchParams.get("q")?.trim() ?? "", "");
          return json(200, songs.map((song) => {
            const key = String(++nextId);
            found.set(key, song);
            return { key, title: song.title, artist: song.artist, album: song.album, artwork: song.artwork };
          }));
        } catch (error) {
          const message = (error as Error).message;
          return json(502, { error: /status (403|429)/.test(message) ? "Apple is limiting searches. Wait a minute, then type again." : message });
        }
      }
      if (request.method === "GET" && url.pathname === "/search") {
        const songs = await find(url.searchParams.get("q")?.trim() ?? "", url.searchParams.get("artist")?.trim() ?? "");
        const results = songs.map((song) => {
          const key = String(++nextId);
          found.set(key, song);
          return `<form class="card pick" method="post" action="/add">${thumb(song.artwork)}<p>${escape(song.title)} · ${escape(song.artist)} (${escape(song.album)})</p>
<input type="hidden" name="key" value="${key}"><button>Add</button></form>`;
        });
        return send(200, await page(songs.length ? "Pick your song:" : "No songs found.", results.join("")));
      }
      if (request.method === "POST" && ["/add", "/remove", "/fix"].includes(url.pathname)) {
        const form = await readForm(request);
        const message = await inTurn(async () => {
          const result = await change(url.pathname, form);
          if (!["Added!", "Removed.", "Updated."].includes(result)) return result;
          const report = await autoSync(file, configFile);
          cover = undefined;
          return [result, ...report].join(" ");
        });
        return send(200, await page(message));
      }
      send(404, "Not found");
    } catch (error) {
      send(500, `<p>${escape(error instanceof Error ? error.message : String(error))}</p><p><a href="/">Back</a></p>`);
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT) || 3000;
  const address = `http://127.0.0.1:${port}`;
  // First run: open the owner setup instead of the playlist.
  const saved = await loadConfig("config.json");
  const first = !saved.spotify?.playlist && !saved.youtube?.playlist;
  const openBrowser = () => {
    if (process.argv.includes("--open") && process.platform === "win32") exec(`start "" ${address}${first ? "/setup" : ""}`);
  };
  createApp("songs.json")
    .on("error", (error: NodeJS.ErrnoException) => {
      console.error(error.code === "EADDRINUSE" ? `Port ${port} is busy. Is Happify already running? Try ${address}` : error.message);
      process.exitCode = 1;
    })
    .listen(port, "127.0.0.1", () => {
      console.log(`Happify is running at ${address}\nClose this window to stop it.`);
      openBrowser();
    });
}

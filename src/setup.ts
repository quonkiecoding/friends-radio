// The owner's setup page: app keys, login, playlist link.
import { loadConfig, saveConfig, LOCAL_TARGETS, NAMES, type LocalTarget, type Account } from "./config.ts";
import { startLogin, finishLogin, accessToken } from "./auth.ts";
import { whoAmI, verifyPlaylist } from "./services.ts";
import { escape } from "./page.ts";
import { STYLE } from "./style.ts";

// Reads the client_secret_….json file that Google lets you download.
export function readSecretFile(text: string, redirect: string): { clientId: string; clientSecret: string } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file is not a client secret file. Download the JSON from Google Cloud and try again.");
  }
  const app = data?.installed ?? data?.web;
  if (typeof app?.client_id !== "string" || typeof app?.client_secret !== "string") {
    throw new Error("No client ID and secret in that file. Download the JSON of an OAuth client.");
  }
  // "Desktop app" clients accept this computer automatically, "Web" clients do not.
  if (!data.installed && !app.redirect_uris?.includes(redirect)) {
    throw new Error(`This is a "Web application" client. Create a "Desktop app" client instead, or add ${redirect} as a redirect URI and download the file again.`);
  }
  return { clientId: app.client_id, clientSecret: app.client_secret };
}

const HELP: Record<LocalTarget, string> = {
  youtube: `<ol>
<li>In <a href="https://console.cloud.google.com" target="_blank" rel="noopener">Google Cloud</a>, create a project and enable <b>YouTube Data API v3</b>.</li>
<li>Set up the consent screen and add your own Google address as a <b>test user</b>.</li>
<li>Create an OAuth client of type <b>Desktop app</b> and choose <b>Download JSON</b>.</li></ol>
<p>Google may warn that the app is not verified: it is your own app, so choose Continue. In testing mode you must log in again after 7 days.</p>`,
  spotify: `<p>Create an app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a> (needs Premium), choose Web API, add the redirect URI shown above and copy the Client ID.</p>`,
};

// Sends the chosen or dropped file's text with the form.
const SCRIPT = `<script>
for (const zone of document.querySelectorAll(".drop")) {
  const form = zone.closest("form"), input = zone.querySelector("input");
  const send = async (file) => {
    if (!file) return;
    if (file.size > 4000) return alert("That file is too large to be a client secret file.");
    form.elements.secretFile.value = await file.text();
    form.submit();
  };
  input.addEventListener("change", () => send(input.files[0]));
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("over"); send(e.dataTransfer.files[0]); });
}
// A file dropped next to the box must not replace the page.
for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault());
</script>`;

export function createSetup(configFile: string) {
  const pending = new Map<string, { target: LocalTarget; verifier: string; redirect: string }>();
  const redirectFor = (host: string, target: LocalTarget) => `http://127.0.0.1:${host.split(":")[1]}/callback/${target}`;
  const hidden = (t: LocalTarget) => `<input type="hidden" name="target" value="${t}">`;

  function keysForm(t: LocalTarget, a: Account | undefined, host: string) {
    if (t === "youtube") {
      return `<form method="post" action="/setup/keys">${hidden(t)}<input type="hidden" name="secretFile">
<label class="drop"><b>Drop your client_secret file here</b><br>or click to choose it<input type="file" accept=".json,application/json"></label></form>
${a?.clientSecret && !a.user ? `<p>File received, but login is not finished. Drop the file again to retry.</p>` : ""}`;
    }
    return `<code>${redirectFor(host, t)}</code><form method="post" action="/setup/keys">${hidden(t)}
<input name="clientId" required placeholder="Client ID" value="${escape(a?.clientId ?? "")}"><button>Log in</button></form>`;
  }

  async function page(host: string, message = "") {
    const config = await loadConfig(configFile);
    const sections = (["youtube", "spotify"] as LocalTarget[]).map((t) => {
      const a = config[t];
      const login = `<details${a?.user ? "" : " open"}><summary>${a?.user ? "Change keys or account" : "How to get your keys"}</summary>${HELP[t]}${a?.user ? keysForm(t, a, host) : ""}</details>`;
      return `<section class="card"><h2>${NAMES[t]}</h2>
${a?.user ? `<p class="ok">✓ Logged in as ${escape(a.user.name)}</p>` : `<p>Not logged in</p>${keysForm(t, a, host)}`}
${a?.playlist ? `<p class="ok">✓ Playlist: ${escape(a.playlist.name)}</p>` : ""}
${a?.user ? `<form method="post" action="/setup/playlist">${hidden(t)}
<input name="link" required placeholder="Paste your ${NAMES[t]} playlist link"><button>Check and save playlist</button></form>` : ""}
${login}</section>`;
    });
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Happify setup</title><style>${STYLE}</style>
<h1>Owner setup</h1><p>Connect one or both services. <a href="/">Back to the playlist</a></p>
${message && `<p class="note">${escape(message)}</p>`}${sections.join("")}
<form method="post" action="/setup/test"><button>Test connection</button></form>${SCRIPT}`;
  }

  // Returns the address of the service's login page.
  async function saveKeys(host: string, form: URLSearchParams): Promise<string> {
    const target = LOCAL_TARGETS.find((t) => t === form.get("target"));
    if (!target) throw new Error("Unknown service.");
    const redirect = redirectFor(host, target);
    const keys =
      target === "youtube"
        ? readSecretFile(form.get("secretFile") ?? "", redirect)
        : { clientId: form.get("clientId")?.trim() ?? "" };
    if (!keys.clientId) throw new Error("Enter a client ID.");
    const config = await loadConfig(configFile);
    // New keys start a fresh account: old tokens and playlists no longer apply.
    const old = config[target]?.clientId === keys.clientId ? config[target] : undefined;
    const account = (config[target] = { ...old, ...keys });
    await saveConfig(configFile, config);
    const { state, verifier, url } = startLogin(target, account, redirect);
    pending.set(state, { target, verifier, redirect });
    return url;
  }

  async function callback(query: URLSearchParams): Promise<string> {
    const login = pending.get(query.get("state") ?? "");
    if (!login) return "That login has expired. Start again.";
    pending.delete(query.get("state")!);
    const code = query.get("code");
    if (!code) return `Login was not completed (${query.get("error") ?? "no code"}). For YouTube, check that your address is a test user.`;
    try {
      const config = await loadConfig(configFile);
      const account = config[login.target]!;
      const token = await finishLogin(login.target, account, login.redirect, code, login.verifier);
      const user = await whoAmI(login.target, token.access_token);
      // Another person's account: forget the old playlist and sync history.
      if (account.user && account.user.id !== user.id) {
        delete account.playlist;
        delete account.synced;
        delete account.unmatched;
      }
      Object.assign(account, { user, refreshToken: token.refresh_token });
      await saveConfig(configFile, config);
      return `Logged in as ${user.name}. Now add the playlist link.`;
    } catch (error) {
      return `${NAMES[login.target]} login failed: ${(error as Error).message}`;
    }
  }

  async function savePlaylist(form: URLSearchParams): Promise<string> {
    const target = LOCAL_TARGETS.find((t) => t === form.get("target"));
    const config = await loadConfig(configFile);
    const account = target && config[target];
    if (!target || !account?.user) return "Log in first.";
    try {
      const token = await accessToken(target, account);
      const playlist = await verifyPlaylist(target, token, account.user.id, form.get("link") ?? "");
      if (account.playlist?.id !== playlist.id) {
        delete account.synced;
        delete account.unmatched;
      }
      account.playlist = playlist;
      return `Verified: ${playlist.name}`;
    } catch (error) {
      return (error as Error).message;
    } finally {
      await saveConfig(configFile, config);
    }
  }

  return { page, saveKeys, callback, savePlaylist };
}

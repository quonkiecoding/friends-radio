// Owner login: OAuth "authorization code with PKCE", redirecting back to this computer.
import { createHash, randomBytes } from "node:crypto";
import type { Account, Target } from "./config.ts";

const PROVIDERS = {
  spotify: {
    authorize: "https://accounts.spotify.com/authorize",
    token: "https://accounts.spotify.com/api/token",
    scope: "playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private",
  },
  tidal: {
    authorize: "https://login.tidal.com/authorize",
    token: "https://auth.tidal.com/v1/oauth2/token",
    scope: "user.read playlists.read playlists.write search.read",
  },
  youtube: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/youtube",
  },
};

export function startLogin(target: Target, account: Account, redirect: string) {
  const state = randomBytes(16).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({
    client_id: account.clientId,
    response_type: "code",
    redirect_uri: redirect,
    scope: PROVIDERS[target].scope,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    ...(target === "youtube" ? { access_type: "offline", prompt: "consent" } : {}),
  });
  return { state, verifier, url: `${PROVIDERS[target].authorize}?${params}` };
}

async function requestToken(target: Target, account: Account, fields: Record<string, string>) {
  const body = new URLSearchParams({ client_id: account.clientId, ...fields });
  if (account.clientSecret) body.set("client_secret", account.clientSecret);
  const response = await fetch(PROVIDERS[target].token, { method: "POST", body });
  if (!response.ok) {
    const reason = (await response.json().catch(() => ({}))) as { error?: string; error_description?: string };
    const detail = [reason.error, reason.error_description].filter(Boolean).join(": ");
    throw new Error(`Login failed (status ${response.status} ${detail}). Check your keys and log in again.`);
  }
  return (await response.json()) as { access_token: string; refresh_token?: string };
}

export const finishLogin = (target: Target, account: Account, redirect: string, code: string, verifier: string) =>
  requestToken(target, account, { grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });

// Spotify may hand out a new refresh token, so the caller must save the account afterwards.
export async function accessToken(target: Target, account: Account): Promise<string> {
  if (!account.refreshToken) throw new Error("Not logged in. Open the setup page.");
  const token = await requestToken(target, account, { grant_type: "refresh_token", refresh_token: account.refreshToken });
  if (token.refresh_token) account.refreshToken = token.refresh_token;
  return token.access_token;
}

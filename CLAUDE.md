# Happify: handoff for AI assistants (23 December 2026)

## Goal
A shared playlist for friends in Belgium and France who use Spotify, YouTube Music or Apple Music.
Friends add songs on a website; they are synced to the owner's Spotify and YouTube playlists.

## The owner
- Credit: @quonkies (https://x.com/quonkies). App name: Happify. Engine version v1.0.0.
- Not comfortable with the terminal. Deploys by uploading files on the GitHub website; Cloudflare builds from the repo.
- Wants a ZIP of the whole project, short step-by-step instructions, a premium Spotify-like look.
- No budget: free tiers only.

## Two apps in one repo
1. Hosted (main): Cloudflare Worker + D1.
   - `cloud/worker.ts`: API, invite code, rate limit, creates its own tables
   - `cloud/owner.ts`: OAuth setup, sync, lock, last sync report
   - `cloud/public/`: `index.html` (friends), `admin.html` (`/admin`), `credit.js`, `logo.png`
   - `wrangler.toml`: no `database_id` (auto-provisioned), `nodejs_compat`, Worker name `happify`
2. Local (older): `src/server.ts` on 127.0.0.1:3000 (`npm run web`, `start.bat`), with owner password
   (`src/login.ts`, `owner.json`), setup, import, panic button, Apple Music copy page. `src/pull.ts` fetches online songs.

`src/sync.ts`, `services.ts`, `auth.ts`, `match.ts`, `youtube.ts` are shared by both.

## Auth
- `OWNER_KEY` (Cloudflare secret) is the `/admin` password. The assistant never set or saw it.
- Invite code: set on `/admin` (stored in D1), else the `INVITE_CODE` secret.
- Spotify: Client ID only (PKCE), Premium needed, redirect `https://<site>/callback/spotify`.
- YouTube: Google "Web application" client, `client_secret` JSON dropped on `/admin`, redirect `/callback/youtube`.
  Logins expire after 7 days while the Google app is in Testing.
- Tokens and secrets live in D1.

## Behaviour
- Adding a song online syncs in the background. Removing on `/admin` syncs too.
- Online order is by `addedAt`; online sync only appends.
- Sync only removes songs it added itself. Existing playlist songs are never moved.
- `/admin` lists the whole Spotify playlist. There the owner may remove any song after confirming. It is
  removed from YouTube too (video saved by sync, or same title and artist).
  "Delete everything" removes Happify's songs, or on request empties both playlists
  (Spotify 100 per request; YouTube 8 per step, 50 quota units per video).
- Main page: playlist columns are #, title and artist, album, added by, duration, links (album hidden when
  narrow; phones show added by under the artist). Songs added by hand show a dash. Rows alternate gray and dark. The Apple Music card opens a guided walk through Apple's
  transfer tool (`cloud/public/apple.js`); `/admin` has the owner version, which saves the share link.
- Sync from one place only (hosted or local), not both.
- Limits per IP: 300 requests per 10 minutes, 200 additions per hour.
- The website shows the Spotify playlist name, picture and songs in Spotify order (songs already there
  come first), then songs not yet sent. Saved in D1 (`snapshot`), reread after 2 minutes and after each
  sync, under the sync lock. Songs already in the playlist cannot be added again.
- Credit picture: `unavatar.io/x/quonkies` (free tier needs the visible "via" link), then `avatar.png`, then logo.
- Search (`cloud/public/search.js`): own ranking over iTunes results (BE, FR, US as backup, typo retries).
  A song is shown only if the typed words match its title or artist (small words such as "the" do not count,
  album alone does not count). Partial matches only for 3+ words when nothing has them all. No fallback to
  unrelated results: "No songs found" is correct. Up to 40 results in a fixed-height scrolling box.
  iPhones are redirected to `musics://` on `/search`, so it falls back to `//search`, then `/api/search`
  (Spotify search with the owner's login, Apple as backup).

- A cron (every 5 minutes, `cloud/watch.ts`) imports songs added by hand in either playlist (3 per run,
  negative IDs, `pulled = 1`) and syncs them to the other. "Sync now" does the same. Manual removals are
  not mirrored: the next sync adds the song back, so remove on `/admin`.

- "Added by" for songs added by hand in Spotify: the owner's own name and picture are automatic; others are
  named by the owner on `/admin` (Names tab, stored in D1 `people`). Spotify does not allow looking them up.
- A song the service refuses (400, 404, 409) is reported and skipped for that run, so it cannot block the rest.

- Deezer: link only. `/admin` saves a public playlist link (D1 `deezer`); the owner keeps it updated with a
  Soundiiz sync from Spotify. Happify never calls Deezer (no new API apps).

- Fun tab on `/admin`: POST `/api/owner/scare` stores a time in D1 `settings`. The main page asks `/api/scare`
  every 5 seconds while visible (public, read only, outside the request limit) and plays
  `cloud/public/horsejumpscare.mp4` once if the press is under 15 seconds old. Muted if the browser blocks sound.
  Hosted only. Not yet tried on real phones.

## Status
- `npm run check` and `npm test` pass (38 tests, simulated services).
- Owner reported: deploy works and all logins work.
- Not yet confirmed by the owner: automatic adding to playlists, delete buttons (cause of failure never
  reproduced), song order fix, new main page design.
- New search ranking and scrolling results (23 December): tested with made-up results only, not live Apple or Spotify.
- Main page screenshotted at desktop and phone size with fake data only. The X picture was never loaded for real.

## Latest session (23 December)
- Added the Fun tab jumpscare. Type check and 38 tests pass (includes trigger and password checks).
  Video playback was not tried in a browser or on a phone.
- Rewrote `README.md` and remade all `assets/guide` pictures with fake data. Not yet viewed on GitHub.
- Soundiiz Free (checked 23 December): one sync, daily at most, 200 songs per run. A third-party claim that
  free daily syncs pause after 30 days is unconfirmed.
- Latest ZIP: `happify-v15.zip`. The owner has not yet confirmed uploading it.
- Owner reported no jumpscare sound on computers. Now any click or key press unlocks sound, and turns it on
  during a silent playback (the old `film.load()` on first tap stopped a playing video). A page never clicked
  or typed in still plays silently (browser rule). Checked in Chromium with a WebM copy; not in Safari,
  Firefox or on phones.

- v15: `/admin` imports a Spotify or YouTube playlist link (`cloud/importlist.ts`, not tried live). Deezer
  time is typed by the owner (D1 `deezerTime`), shown on the main page. Happify does not check it.
- Owner is happy with the README.

- v16: link preview for Discord etc. Open Graph tags in `cloud/public/index.html`, card `cloud/public/preview.png`
  (1200x630, fixed image with the logo; remake it if the logo, name or services change). The Worker runs first on `/`
  (`run_worker_first`, `ASSETS` binding) and replaces `__SITE__` with the site's address. `npm run check` and
  40 tests pass; checked with local `wrangler dev`. Not yet deployed or pasted into Discord.

- v17: experimental second Spotify app on `/admin` Setup (closed card, same steps, switch button). `config.spotify`
  is always the app in use; the other waits in `config.otherSpotify`; `spotifySlot` is its number. Switching runs
  under the sync lock, checks the other login first, and carries `synced`/`unmatched` over when both use the same
  playlist. Hosted only. Simulated tests only. ZIP: `happify-v17.zip`, not yet uploaded by the owner. Spotify (July 2026): 25 apps per developer account, one shared quota.

- v18: `api()` in `src/services.ts` records Spotify 429s (`Retry-After` seconds only; missing means unknown, never
  guessed). Saved in D1 `spotifyLimit`, shown above the `/admin` tabs (`setup/limit`) with a countdown in the
  browser's timezone; removed after the next successful Spotify change. Login code and sync logic unchanged.
  Second Fun module: `cloud/public/fasthorse.mp4` (`/api/scare` now also returns `film`). Type check and 42 tests
  pass; page checked in Chromium with fake data and a WebM copy. Not deployed, no real 429 seen, no phones.
  ZIP: `happify-v18.zip`.

- v20 (24 December): README updated for TIDAL and recent features, with `assets/demo.gif` under the logo. No code changes.
  `assets/guide/how-it-works.png` is no longer used (replaced by a Mermaid diagram). ZIP: `happify-v20.zip`.

- v21: owner reported the playlist picture disappeared. Cause on their site not confirmed. `readSpotify` now keeps the last
  picture when reading songs fails or Spotify sends none, and saving a playlist or switching app marks `snapshot`
  old instead of deleting it (saving TIDAL or YouTube leaves it alone). Tests and type check pass. Not deployed.
  ZIP: `happify-v21.zip`.

- v22: main page song rows have one "Platforms" button with a small menu (logos) instead of separate links.
  Tests pass; checked in Chromium with fake data, desktop and phone width. `assets/guide` pictures still show the old
  links. ZIP: `happify-v22.zip` (includes the v21 picture fix).

- v23: `/admin` Setup has a Playlist cover card (Spotify's picture or an upload, shrunk in the browser to a 640px JPEG,
  D1 `cover`, served publicly at `/api/cover`). Website only. Tests pass; admin card checked in Chromium with fake
  data. Not deployed. ZIP: `happify-v23.zip`.

## Next ideas (not agreed or built)
Check the unconfirmed items first. Then: undo for a friend's own addition, 30-second previews from Apple's
search results, pasted song links, add to home screen.

## Open
- Imported songs (local) get no Apple Music link.
- YouTube matching can fall back to the same title by another artist.
- Local `songs.json` is not written atomically.
- No Apple Music sync (paid membership).
- README pictures in `assets/guide` are screenshots with fake data (23 December); retake them when pages change.

## Rules
- Run `npm run check` and `npm test` after changes.
- Never commit `.env`, keys, `config.json`, `owner.json`, `songs.json` or `client_secret*`.
- Never overwrite a damaged `songs.json` with an empty list.
- Local tests pass `locked = false` to `createApp`, except `test/login.test.ts`.
- Check current API terms and limits before changing sync.

- v19: TIDAL (experimental, hosted only). `src/tidal.ts` uses the official API: PKCE, Client ID only, scopes
  `user.read playlists.read playlists.write search.read`, redirect `https://<site>/callback/tidal`. Tutorial on
  `/admin` Setup; main page card and per-song link once a playlist is saved (empty link switches it off).
  One way only: songs added inside TIDAL are not imported. 5 new songs per sync run (free-plan request limit).
  Sync trusts its own record instead of reading the playlist, so a song removed inside TIDAL is not re-added.
  44 tests and type check pass (simulated TIDAL built from third-party descriptions of the API); pages checked
  in Chromium with fake data. NOT tried against real TIDAL: dashboard wording, search and playlist response
  shapes, quota. Terms: TIDAL's developer guidelines reportedly forbid transfer to or from other services
  without written approval (warning shown in the tutorial). `icons/tidal.svg` is a generic placeholder.
  `preview.png` and `assets/guide` pictures do not show TIDAL. ZIP: `happify-v19.zip`, not yet uploaded.

<div align="center">

<img src="assets/demo.gif" alt="Demo: quonkie joins, adds November to Friday Friends, and it is sent to the music services" width="900">

# Happify

**One shared playlist for friends who use different music apps.**

Spotify · YouTube Music · TIDAL · Deezer · Apple Music

[Features](#features) · [What you need](#what-you-need) · [Setup](#setup) · [For friends](#for-friends) · [Admin page](#the-admin-page) · [Help](#problems-and-fixes)

<sub>All pictures use made-up names and playlists.</sub>

</div>

## Features

- **Add once.** Spotify, YouTube Music and TIDAL (experimental) get new songs automatically.
- **See who added what**, with names for friends who add songs directly in Spotify.
- **Your own cover.** Use the Spotify playlist picture or upload your own under **Setup** → **Playlist cover**. It changes the website only.
- **Listen where you like.** The main page links to every playlist you connect.
- **Import a playlist** from a Spotify or YouTube link.
- **Deezer** through Soundiiz, with the daily update time shown to friends.
- **Guided Apple Music copy** for the owner and for friends.
- **Invite code** so only your friends can add songs.
- **Spotify limit countdown** on the admin page when Spotify asks Happify to wait.
- **Spare Spotify app** you can switch to (experimental).
- **Link preview** card when you share your address, for example on Discord.
- **Two horse videos** you can send to everyone on the site 🐴🐎

<p align="center"><img src="assets/guide/main.png" alt="The Happify main page with an example playlist"></p>

## How it works

```mermaid
flowchart LR
  F([Friends add a song]) --> H[Happify]
  H -->|automatic| S[Spotify]
  H -->|automatic| Y[YouTube Music]
  H -->|automatic, experimental| T[TIDAL]
  S -->|Soundiiz, daily| D[Deezer]
  S -.->|copied by hand| A[Apple Music]
```

## What you need

**To host it (all free):** a [GitHub](https://github.com) account and a [Cloudflare](https://dash.cloudflare.com/sign-up) account. No terminal.

**For each music app you want.** You can skip the ones you don't use, but Deezer needs the Spotify playlist.

| Platform | What the owner needs | How new songs arrive |
| --- | --- | --- |
| 🟢 **Spotify** | **Spotify Premium** and a playlist | Automatic, usually right away |
| 🔴 **YouTube Music** | A Google account and a playlist (no Premium needed by Happify) | Automatic, within YouTube's daily quota |
| ⚫ **TIDAL** (experimental) | A TIDAL account and a playlist. [Read the warning](#optional-tidal-experimental) | Automatic, 5 new songs every 5 minutes |
| 🟣 **Deezer** | A Deezer account and a [Soundiiz](https://soundiiz.com) account | **Through Soundiiz only, once a day at most** |
| 🩷 **Apple Music** | **An Apple Music subscription** | Not automatic. Copy the playlist again by hand |

Friends only need the invite code to add songs. To listen, they use their own music app.

## Setup

Do steps 1 to 5 once. Then add TIDAL, Deezer or Apple Music if you want them.

### Step 1: put the files on GitHub

<p align="center"><img src="assets/guide/github-upload.png" alt="Unzip, create a repository, upload the files, commit"></p>

> [!IMPORTANT]
> Upload what is **inside** the unzipped folder. `wrangler.toml` must be at the top of the repository.

### Step 2: deploy on Cloudflare

<p align="center"><img src="assets/guide/cloudflare-deploy.png" alt="Six steps to deploy on Cloudflare"></p>

Buttons look different? See Cloudflare's [Workers Builds guide](https://developers.cloudflare.com/workers/ci-cd/builds/).

### Step 3: add your two secrets

<p align="center"><img src="assets/guide/cloudflare-secrets.png" alt="Add OWNER_KEY and INVITE_CODE as secrets"></p>

### Step 4: connect Spotify and YouTube

Open `https://<your-address>.workers.dev/admin` and log in with your `OWNER_KEY`.

<p align="center"><img src="assets/guide/admin-login.png" alt="Admin login" width="640"></p>

Go to **Setup** and open a service. Follow its numbered steps; your redirect address is ready to copy.

<p align="center"><img src="assets/guide/admin-setup.png" alt="The Setup tab with the Spotify steps" width="640"></p>

Set your YouTube playlist's ordering to **Manual**, then press **Sync now** at the top.

#### Second Spotify app (experimental)

Under **Setup**, open **Spotify app 2**. It has the same steps as the first: create another app in the Spotify dashboard, add the same redirect address, paste its Client ID, connect, and save your playlist (use the same link to keep things the same for your friends). **Switch to app 2** and **Switch back to app 1** change which one Happify uses.

Apps on the same Spotify account [share one quota](https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates), so a second app is a spare, not extra requests.

### Step 5: invite your friends

Send them your address and the invite code. You can change the code under **Invite**.

<p align="center"><img src="assets/guide/admin-invite.png" alt="The Invite tab" width="640"></p>

### Optional: Deezer

Happify does not talk to Deezer. [Soundiiz](https://soundiiz.com) copies your Spotify playlist there.

1. Sign in to Soundiiz and connect Spotify and Deezer.
2. Open **Tools → Synchronize**.
3. Source: your Spotify playlist. Destination: a Deezer playlist.
4. Choose to **replace** the destination tracks (removed songs then disappear too) and set it to **Daily**.
5. Make the Deezer playlist **public** and copy its link.
6. In `/admin` → **Setup**, paste the link and set the daily sync time you chose, and press **Save Deezer**.

The main page shows friends that time (Belgium/France). Happify does not check that the sync really ran.

<p align="center"><img src="assets/guide/admin-deezer.png" alt="Saving the Deezer playlist link" width="640"></p>

> [!NOTE]
> Soundiiz Free allows **one** automatic sync and copies **up to 200 songs** per run. Longer playlists need a paid plan.
> If new songs stop arriving, open Soundiiz and check that the sync is still on. See its [current plans](https://soundiiz.com/pricing).

### Optional: TIDAL (experimental)

Read this first: TIDAL's [developer guidelines](https://developer.tidal.com/documentation/guidelines/guidelines-developer-guidelines) do not allow moving data between TIDAL and another service without written approval. Using this is at your own risk.

In `/admin` → **Setup**, open the **TIDAL** card and follow its steps. TIDAL appears on the main page once the playlist is saved. Songs go from Happify to TIDAL only, 5 new songs every 5 minutes.

- Songs added inside TIDAL are not imported.
- A song you remove inside TIDAL is not added back. Removing it on `/admin` removes it from TIDAL too.
- To switch TIDAL off, save it with an empty playlist link.
- This feature has only been tested with a simulated TIDAL, not the real service.

### Optional: Apple Music

In `/admin` → **Setup**, press **Start guided setup**. It walks you through Apple's transfer tool and saves your
playlist link. Friends get their own guide on the main page.

<p align="center"><img src="assets/guide/apple-guide.png" alt="The guided Apple Music setup" width="320"></p>

## For friends

1. Type the invite code and your name (only once).
2. Search for a song.
3. Press **Add**.

<p align="center"><img src="assets/guide/search.png" alt="Search results with Add buttons"></p>

It works on phones too.

<p align="center"><img src="assets/guide/phone.png" alt="Happify on a phone" width="300"></p>

Songs added by hand in Spotify or YouTube are picked up by a check every 5 minutes and copied to the other one.

## The admin page

| Tab | What it does |
| --- | --- |
| **Songs** | See, remove and import songs |
| **Names** | Name friends who added songs directly in Spotify |
| **Setup** | Connect services, switch Spotify apps and save playlist links |
| **Invite** | Change the invite code |
| **Delete** | Delete many songs at once |
| **Fun** | Horse jumpscare 🐴 and fast horse 🐎 |

### Remove a song

Remove songs **here**, not in Spotify or YouTube, or the next sync puts them back. Happify asks first.

<p align="center"><img src="assets/guide/admin-songs.png" alt="The Songs tab" width="640"></p>

<p align="center"><img src="assets/guide/admin-remove.png" alt="Confirmation before removing" width="640"></p>

### Import a playlist

Under **Songs**, paste a Spotify or YouTube playlist link and press **Import**. Its songs are added to Happify and to your playlists.

### Spotify limit

If Spotify asks Happify to slow down, a card above the tabs shows it, with a countdown when Spotify says how long.

### Name your friends

<p align="center"><img src="assets/guide/admin-names.png" alt="The Names tab" width="640"></p>

### Delete everything

<p align="center"><img src="assets/guide/admin-delete.png" alt="The Delete tab" width="640"></p>

> [!CAUTION]
> This cannot be undone. **Empty both playlists** also removes songs you had before Happify.

### Horse videos

**Fun → Jumpscare everyone** or **Send the fast horse** plays a short video for everyone who has the site open. Browsers may mute it for
people who have not tapped or clicked the page yet.

<p align="center"><img src="assets/guide/admin-fun.png" alt="The Fun tab" width="640"></p>

## Problems and fixes

| Problem | Fix |
| --- | --- |
| "Wrong invite code" | Ask the owner for the newest code |
| YouTube stopped after a week | Connect YouTube again under **Setup** (happens while the Google app is in Testing) |
| New songs are in the wrong place on YouTube | Set the playlist's ordering to **Manual** |
| "The playlists are busy syncing" | Wait a minute and try again |
| A song is "not on Spotify yet" | Press **Sync now** and read the message |
| Spotify says to wait | See the limit card on `/admin` and try again after the countdown |
| TIDAL is behind | It takes 5 new songs every 5 minutes. Check the message after **Sync now** |
| Deezer is behind | Wait for the next daily Soundiiz run, or check the sync is still on |
| Deploy fails on the `DB` binding | Check that the build's API token may edit D1 |

## Good to know

- Spotify, YouTube Music, TIDAL, Deezer and Apple Music names and logos belong to their owners.
- Limits per IP address: 300 requests per 10 minutes and 200 added songs per hour.
- YouTube gives 10,000 quota units a day by default. Adding or removing a video costs 50.
- The page shows up to 1,000 songs from Spotify.
- Songs, names and login tokens are stored in your own Cloudflare database.
- Anyone with the address can see the playlist links. The song list needs the invite code.
- The maker's picture comes from [unavatar.io](https://unavatar.io), and search goes to Apple.
- To update, upload the changed files to GitHub. Your songs stay.

> [!WARNING]
> Never upload `.env`, `config.json`, `owner.json`, `songs.json` or any `client_secret` file.

<details>
<summary><b>Running the older local version on your own computer</b></summary>

There is also an older local version, only for the owner. **Use either the online or the local version to sync, not both.**

You need [Node.js](https://nodejs.org) 20 or newer.

**Windows:** double-click `start.bat`.

**Mac, Linux or Codespaces:**

```bash
npm install
npm run web
```

Open <http://127.0.0.1:3000>. You create a password the first time (12+ characters, with a small letter,
a capital and a number). Forgot it? Delete `owner.json` and restart. Connect your accounts at `/setup`;
for YouTube the local version needs a **Desktop** client.

It can also paste links, import songs from your playlists, list songs to copy to Apple Music by hand,
fix wrong matches and empty the playlists with a panic button.

| Command | What it does |
| --- | --- |
| `npm start` | Add a song |
| `npm run list` | Show the list |
| `npm run remove -- 2` | Remove song 2 |
| `npm run fix -- 2 youtube none` | Mark song 2 as not on YouTube (`auto` undoes it) |
| `npm run sync` | Sync the playlists |
| `npm run livetest` | Read-only check of your accounts |
| `npm run pull` | Fetch songs friends added online ([how](cloud/HOSTING.md)) |
| `npm run page` | Write a read-only `page.html` |

</details>

<details>
<summary><b>Development</b></summary>

TypeScript. The website is in `cloud/`, shared logic in `src/`, tests in `test/`.

```bash
npm test
npm run check
```

The tests use simulated services and do not touch your accounts.

</details>

<div align="center"><sub>Made by <a href="https://x.com/quonkies">@quonkies</a> · Engine version v1.0.0</sub></div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img alt="Lodestar" src="docs/logo-light.png" height="72">
  </picture>
  <br>
  <em>Music you hear, never store.</em>
</p>

---

Lodestar is your own music service. Star a song or an album and Lodestar finds it on Usenet, streams it in through [InfiniDysk](https://github.com/infinidysk) and plays it to your browser, your phone and your car. Nothing is downloaded to your server: the songs you star simply become playable.

**Lodestar comes in two parts, both in this repository:**

1. **The server**, which you run yourself with Docker. It does the finding and streaming, and it serves the website you listen on. [Set it up](#set-it-up) first.
2. **The Android app** (optional), which connects to your server. Your server hands it out, so you don't need to download it from here. The download under Releases is the same app.

![Lodestar's home page](docs/screenshots/home.webp)

## What it does

- **Star to listen.** Search for any song, album or artist. Star what you want and it's ready to play a moment later, in lossless quality where it exists.
- **A proper player.** A full-screen player with a visualiser (Aurora, Spectrum or Halo), an equaliser and a queue.
- **Even volume.** Every song plays at the same loudness, so you're not reaching for the volume between tracks. Like a streaming service, every song gets its level before it can be played: its ReplayGain tag where it has one, otherwise Lodestar measures it as it imports (FLAC, MP3 and AAC). You can turn it off in Settings.
- **Discover.** New releases from artists you like, songs picked from what you star and play, similar artists and the albums chart, each with 30-second previews.
- **Stats.** Time listened, top artists, songs and albums, streaks and more. Bring in your history from Spotify, Last.fm or ListenBrainz.
- **Scrobbling** to Last.fm and ListenBrainz.
- **Your own NZBs.** Drop an NZB on the Import page and Lodestar works out which album it is. When it isn't sure, it asks.
- **FLAC check.** Lodestar listens to a few seconds of each new FLAC and spots ones made from MP3 or AAC files, then looks for a genuine copy. It can check the songs you already have too, and shows you the spectrogram.
- **Guests can add songs.** Show a code on the TV and friends add songs to what's playing from their own phones, with no account and nothing to install.
- **Android app.** The same look as the website, with background play, lock-screen controls, downloads for no-signal moments and Android Auto.

## Screenshots

| | |
|---|---|
| ![Full-screen player](docs/screenshots/player.webp) | ![An album page](docs/screenshots/album.webp) |
| ![Discover](docs/screenshots/discover.webp) | ![Stats](docs/screenshots/stats.webp) |
| ![Your library](docs/screenshots/library.webp) | ![Import](docs/screenshots/import.webp) |

The Android app:

| | | | | |
|---|---|---|---|---|
| ![Home](docs/screenshots/app-home.webp) | ![Album](docs/screenshots/app-album.webp) | ![Player](docs/screenshots/app-player.webp) | ![Discover](docs/screenshots/app-discover.webp) | ![Downloads](docs/screenshots/app-downloads.webp) |

## What you need

- **Docker** on the machine that will run Lodestar.
- **[InfiniDysk](https://github.com/infinidysk)**, with its files mounted into Lodestar's container. It streams music from Usenet without downloading it.
- **[Prowlarr](https://prowlarr.com)** with at least one Usenet indexer, so Lodestar can search for releases.
- **A Usenet provider**, set up in InfiniDysk.

Lodestar uses Deezer's public catalogue for search, artwork and track lists. It needs no Deezer account.

## Set it up

```bash
git clone <this repository> lodestar && cd lodestar
cp deploy/env.example deploy/.env
docker compose -f deploy/compose.yaml up -d --build
```

Before starting it, open `deploy/compose.yaml` and point the InfiniDysk volume at the folder where InfiniDysk's files appear on your machine.

Then open `http://<your server>:3075`. The first visit walks you through:

1. **Your account.** A name, username and password. Sign-up closes once it exists.
2. **InfiniDysk.** Its address, API key, download client key and the folder its files appear in.
3. **Prowlarr.** Its address and API key.
4. **Your first stars.**

Each connection is tested before it's saved. You can change them later under Settings, Connections. Nothing in `.env` has to be filled in.

Put Lodestar behind HTTPS (a reverse proxy such as Nginx Proxy Manager or Caddy) before using it away from home. The Android app needs an `https://` address.

## The Android app

The app needs a Lodestar server to connect to; it does nothing on its own. Each Lodestar server hands out its own copy of the app. Open Settings, App on the website and scan the QR code with your phone, or download the APK from there. The app checks your server for updates each time it opens.

On first launch, type your server's address on the sign-in screen, then sign in with your Lodestar account.

**Android Auto:** Android Auto only lists apps from the Play Store until you allow others. Open Android Auto's settings on your phone, tap **Version** about ten times to turn on developer settings, then tick **Unknown sources** in the developer settings.

## The TV app

Lodestar for Android TV (tested on the NVIDIA Shield) is a separate, lighter app built for the remote. Each release on GitHub carries it as `lodestar-tv.apk`.

1. On the TV, install **Downloader** by AFTVnews from the Play Store.
2. Open this address in Downloader (or a short code made for it with the [AFTVnews URL shortener](https://www.aftvnews.com/?p=34920)): `https://github.com/althedrunk/lodestar/releases/latest/download/lodestar-tv.apk`. Android asks once to let Downloader install apps.
3. Open Lodestar on the TV and point your phone's camera at the QR code. The phone app asks you to approve, and the TV signs in by itself. Your phone and TV need to be on the same Wi-Fi; signing in with a password works too.

The TV app checks GitHub for a newer release each time it opens and offers to update itself. Signed-in TVs can be signed out from your server (`DELETE /api/devices/:id`, see [the API](docs/api.md)).

### Building the app yourself

The app is built by GitHub Actions (`.github/workflows/android.yml`) on every push that changes `android/`, and a tag like `android-v0.1.0` makes a release. To build your own:

1. Make a signing key (`keytool -genkeypair -v -keystore lodestar.jks -alias lodestar -keyalg RSA -keysize 4096 -validity 10000`). Keep a copy somewhere safe: an app signed with a different key can't update the installed one.
2. Add these Actions secrets to your repository: `LODESTAR_KEYSTORE_B64` (the key file as base64), `LODESTAR_KEYSTORE_PASSWORD`, `LODESTAR_KEY_ALIAS` and `LODESTAR_KEY_PASSWORD`.
3. Push, then put the build on your server for your phones to pick up:

```bash
DATA_DIR=/path/to/lodestar/data scripts/publish-apk.sh run <run-id>   # any build
DATA_DIR=/path/to/lodestar/data scripts/publish-apk.sh android-v0.1.0  # a release
```

`DATA_DIR` is the folder mounted at `/data` in Lodestar's container. The script needs the [GitHub CLI](https://cli.github.com).

## Good to know

- **Backed up nightly.** Your stars, history and settings are copied every night and can be restored under Settings, Backups. Keep a copy on another disk too: see [Backups](docs/how-it-works.md#backups).
- **Streaming only.** Lodestar never downloads and unpacks releases. Releases InfiniDysk can't stream (compressed RAR archives, or ones with missing articles) are skipped, and Lodestar tries the next one.
- **Your library is your stars.** What you've starred is what you have. Playlists are there if you want them, made from your starred songs in any order you like.
- **One account per server** for now.

## More

- [How it works](docs/how-it-works.md): how a star becomes a playable song, and how the parts fit together.
- [API](docs/api.md): every route the website and app use.

## Development

- `server/`: TypeScript run directly by Node 24, with Hono and Node's built-in SQLite. `npm start` in `server/` (it keeps its data in `DATA_DIR`).
- `web/`: React and Vite. `npm run dev` in `web/` passes `/api` through to `http://localhost:3075`, or to `LODESTAR_API`.
- `android/`: Kotlin, Jetpack Compose and Media3. Open `android/` in Android Studio. Debug builds sign in to the stand-in server in `android/tools/shots`, which the **Android screenshots** workflow uses to photograph every screen on an emulator.

## Licence

Lodestar is free software under the [GNU General Public License v3.0](LICENSE): you can use, change and share it, and anything you share that's built from it must be shared under the same licence. The Sora and Geist fonts are under the SIL Open Font License (`android/licences/`).

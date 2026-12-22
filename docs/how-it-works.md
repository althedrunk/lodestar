# How Lodestar works

> A lodestar is the guiding star sailors steered by. Usenet is the endless night sky; Lodestar picks out the stars you love and brings them to you.

Lodestar keeps no music on disk. Every song streams from Usenet through InfiniDysk, and your library is simply the songs you've starred. The server keeps only a small SQLite database.

## From a star to a playable song

1. **Search.** Lodestar searches Deezer's public catalogue. Results are ranked by popularity, so the real song comes before covers, and each album comes with its full track list: durations, disc and track numbers, and artwork.
2. **Star.** Starring a song or an album is the request.
3. **Find.** The server searches your indexers through Prowlarr. It keeps releases that match the artist, album and edition (catalogue numbers, size against running time) and ranks them by your quality choice: lossless FLAC first by default, hi-res FLAC or 320 kbps MP3 if you prefer.
4. **Stream-import.** The NZB goes to InfiniDysk in its own category (`lodestar`). InfiniDysk records where each piece sits on Usenet; nothing is downloaded.
5. **Keep only what you starred.** Lodestar reads each file's tags and running time, which needs only the start of each file. It matches the files against the album's whole track list, keeps the songs you starred and removes the rest from InfiniDysk. A release that worked before is tried first for later stars on the same album.
6. **Play.** The website and app stream the file from the Lodestar server, with seeking.

InfiniDysk can only stream files an archive stored as they are. Many music releases store the songs but compress the rip log, cue sheet or playlist that comes with them, and InfiniDysk then fails the whole import over that one file. When that happens Lodestar adds those kinds of file (`*.log`, `*.cue`, `*.txt`, `*.m3u` and the like, none of them media) to InfiniDysk's Blocked files setting and runs the import again, once. If a release can't be streamed for any other reason (the songs themselves compressed, or missing articles), Lodestar notes why and moves on to the next one. When every release has been tried, it searches again later. The Activity panel shows what it's doing.

## Matching files to songs

Files are matched to songs on title, track number and running time. A few things make this harder than it sounds, and Lodestar handles them:

- **Editions.** The same album often exists as several editions (deluxe, remastered, with or without dialogue). When your stars are on one edition, that edition wins.
- **Labels.** Catalogues name the same recording differently ("Shallow" and "Shallow (Radio Edit)"). When only labels like these differ and the running time agrees within three seconds, it counts as the same song. Live, acoustic, remix, instrumental and demo versions never do.
- **Catalogue mistakes.** When a song you starred is still missing and the release holds a file nobody claimed that runs the same length, Lodestar keeps that file and asks on the Import page whether it's the song.
- **One album listed twice** in the catalogue is treated as one choice.

## Playlists

A playlist is a list of songs from your stars, in an order you choose. It never holds anything else, so every song in one is yours to play. Unstar a song and it leaves its playlists too, but its place is kept: Undo, or starring it again later, puts it back where it was. The website and both apps show the same playlists.

## Your own NZBs

NZBs dropped on the Import page, or added to the `lodestar` category in InfiniDysk, are picked up within a minute. Lodestar reads the files' tags, works out the album and keeps the songs you've starred from it (all of them if you haven't starred any). If it holds some starred songs and some not, it asks which to keep. If it isn't sure which album it is, it asks with its best guesses and a search box. Imports add up: one-song NZBs for the same album each fill their own song.

## When an import fails

The Health tab on the Import page lists what didn't work in the last 30 days, with the reason in plain words and InfiniDysk's own message under "Technical details". Albums still missing songs come first; the rest are ones another copy has sorted out since.

"Try again" on an album searches afresh and gives another go to the copies that could work this time. Ones that would only fail the same way, such as a passworded archive or songs compressed inside a RAR, are left alone. On its own, Lodestar leaves a failed copy be for a week. "Try again" on your own NZB looks at its files again if InfiniDysk has them, and otherwise has InfiniDysk run it again from the NZB it kept.

## Backups

Every night at 3:30 (the server's time) Lodestar copies its database, packs it and then unpacks the result to check it's whole and holds the same number of stars and listens. If the server was off, it catches up when it's next on. It keeps the last 14 nights, then one a month for a year. A backup holds your stars, listening history, settings, account and connection keys, but no music and no sign-ins.

**Restoring** is under Settings, Backups. Lodestar first backs up what you have now, then restarts with the chosen backup. Whoever is signed in stays signed in if the backup has the same account. Afterwards it checks your songs against InfiniDysk: any whose file has gone are found again. Music added since that backup is still in InfiniDysk's `lodestar` category, so it's picked up again like your own NZBs.

**Where they go.** `backups` in the data folder, unless `BACKUP_DIR` names another folder inside the container. Another disk is best: mount it in `compose.yaml` and point `BACKUP_DIR` at it. The container's user (id 1000) must be able to write there.

**By hand**, if Lodestar won't start: stop it, unpack a backup into the data folder as `restore.sqlite`, then start it. The database it replaces is kept beside it as `before-restore.sqlite`.

```bash
docker stop lodestar
gunzip -c data/backups/lodestar-<date>-nightly.sqlite.gz > data/restore.sqlite
docker start lodestar
```

**On a new server**: set Lodestar up with any account, then choose the downloaded file under Settings, Backups. You then sign in with the account from the backup.

## The parts

- **`server/`**: TypeScript run directly by Node 24 (no build step), Hono for the web server, Node's built-in SQLite and `music-metadata` for tags. One small Docker image that idles at about 35 MB.
  - `catalog/`: Deezer search, albums, artists and charts.
  - `sources/`: Prowlarr search and the release matching rules.
  - `infinidysk.ts`: InfiniDysk's download client and file APIs, all in one place.
  - `worker.ts`: turns stars into playable files.
  - `imports.ts`, `lookalikes.ts`: your own NZBs.
  - `playlists.ts`: playlists made from your stars.
  - `importhealth.ts`, `reasons.ts`: what failed, and why in plain words.
  - `backups.ts`: nightly backups and restoring.
  - `history.ts`, `stats.ts`, `scrobble.ts`: listening history, Stats and scrobbling.
- **`web/`**: the website and web player (React, Vite, TypeScript), built to static files that the server serves. One container, one address.
- **`android/`**: the Android app (Kotlin, Jetpack Compose, Media3). It matches the website's design and adds background play, lock-screen and notification controls, Bluetooth, downloads to the phone and Android Auto. It updates itself from your own server.

## Design

Dark by default (midnight blue-black `#0B0D14` with a polar blue accent `#8CC8FF`), with a Day theme and six accent colours. Headings are set in Sora and everything else in Geist, both self-hosted under the SIL Open Font License. The mark is a four-point star with a blue centre. Settings, Appearance has a text size and a compact layout for the website: the build multiplies every font size in `styles.css` by `--text-scale`, so new styles follow it without any extra work.

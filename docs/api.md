# Lodestar API

The website and the Android app use the same API. Every route except `/api/health`, `/api/setup`, `/api/register`, `POST /api/session` and the [guest routes](#guests) needs either the website's session cookie or `Authorization: Bearer <LODESTAR_TOKEN>` (or `?token=` for players). `LODESTAR_TOKEN` is set in `.env` and is meant for scripts.

Sign-in: the first visit creates the only account (`POST /api/register`); sign-up then closes. Sessions last 180 days. Ten wrong passwords from one address pause sign-in from that address for 15 minutes.

## Music, library and playback

| Route | |
|---|---|
| `GET /api/setup` | whether the first account still needs creating |
| `POST /api/register` | create the first account: `{ name, username, password }` |
| `POST /api/session` | sign in with `{ username, password }`; `GET` says who's signed in, `DELETE` signs out |
| `POST /api/devices` | sign in another device (a TV approved from the phone) as you: `{ name }` gives `{ cookie, session, maxAgeDays, user }`, a new session for the device to keep as that cookie. Needs a signed-in session, not the token |
| `GET /api/devices` | devices signed in that way: `{ devices: [{ id, name, createdAt, lastSeen }] }` |
| `DELETE /api/devices/:id` | sign one of them out |
| `GET /api/home` | the album to jump back into, the banner's spotlights (jump back in, a new release from your artists, this week in an earlier year, a favourite gone quiet), recent stars, most played |
| `GET /api/discover?tz=` | Discover: new releases from your artists, songs picked for you, similar artists and the albums chart, in the sections and order saved in preferences (`discover`). With listening history imported, also `favourites` (most played songs not in your stars), `moment` (what you play at this time of the week, with a `title`; needs `tz`) and `forgotten` (loved, but not played for a year). Their items are songs with `because`, `listens`, `lastPlayed` and `starred` |
| `GET /api/preview/:id` | a song's 30-second preview, passed through from Deezer |
| `GET /api/app/latest` | the newest Android app: `{ versionCode, versionName, size, sha256, at, changes }`, where `changes` is what's new, newest version first (`[{ version, items }]`), or 404 |
| `GET /api/app/apk` | that app's APK |
| `GET /api/search?q=` | songs, albums and artists |
| `GET /api/albums/:id` | an album with each song's star and state |
| `GET /api/artists/:id` | top songs and albums, and `history` (your listens, first and last listen, most played, milestones) or null |
| `POST /api/tracks/:id/star` | star a song |
| `POST /api/tracks/star` | star several songs: `{ ids }` (up to 100), replies `{ starred }` |
| `POST /api/albums/:id/star` | star every song on an album |
| `DELETE /api/tracks/:id/star` | unstar a song: `{ id, starred, removedAt }` |
| `DELETE /api/albums/:id/star` | unstar a whole album: `{ id, starred, removedAt }` |
| `POST /api/stars/restore` | undo an unstar: `{ trackIds, removedAt }` puts back the stars removed at that moment, with their original dates; `{ restored }` |
| `POST /api/tracks/:id/now-playing` | tell scrobbling services what's playing |
| `POST /api/tracks/:id/played` | count a listen and scrobble it (sent at half the song, or four minutes) |
| `GET /api/library` | your starred songs: `ready`, `finding` (with its current `stage`) or `not-found` |
| `GET /api/playlists` | your playlists, last changed first: `{ playlists: [{ id, name, createdAt, updatedAt, trackIds }] }`. Only starred songs show; an unstarred one keeps its place for when it's starred again |
| `POST /api/playlists` | make one: `{ name, trackIds? }` (starred songs only; others are left out) |
| `PATCH /api/playlists/:id` | `{ name?, trackIds? }`: rename it, or put its songs in this order (any left out go after) |
| `DELETE /api/playlists/:id` | delete it; `POST /api/playlists/:id/restore` brings it back within a day |
| `POST /api/playlists/:id/songs` | add starred songs: `{ trackIds, at? }`, at the end or before song number `at` (from 0). Replies with the playlist and how many were `added` |
| `DELETE /api/playlists/:id/songs/:track` | take a song out; replies with the playlist |
| `GET /api/albums/:id/copies` | every copy found for an album (`?fresh=1` searches again), with the one in use, failed and blocked ones |
| `POST /api/albums/:id/copies/:copy/use` | use that copy instead (lets the current one go); `.../block` blocks it, `DELETE .../block` unblocks |
| `POST /api/albums/:id/nzb` | your own NZB for an album (file as the body, name in `X-Filename`); once it's in, the starred songs it holds take over from the copy you had |
| `GET /api/imports` | imports from the last 30 days, plus any still working or waiting on you |
| `POST /api/imports/nzb` | an NZB without an album: Lodestar works out which album it is |
| `GET /api/imports` → `lookalikes` | files held back because they run the same length as a starred song still waiting; answer with `POST /api/lookalikes/:id/yes` (link it) or `.../no` (let it go) |
| `POST /api/imports/:id/adopt` | `{ albumId, tracks? }`: say which album an import is, and optionally which of its songs to keep (fills the songs that have no file yet; if it holds nothing new, its songs take over); `.../ignore` ignores it, `DELETE` removes it from InfiniDysk |
| `GET /api/imports/health` | what failed in the last 30 days and why, in plain words: albums still stuck, ones being tried again, ones another copy has since sorted, your own NZBs that failed, and a count per reason |
| `POST /api/imports/:id/retry` | another go at one of your own NZBs that failed; answers with its id, which changes when InfiniDysk runs it as a new job |
| `POST /api/albums/:id/retry` | search afresh for an album whose copies failed, and try again the ones that could work this time |
| `POST /api/albums/:id/look-again` | search again now for an album nothing was found for |
| `GET /api/flac-check` | FLAC check settings, counts, library check progress and flagged songs; `PATCH` with `{ on?, action?: "replace" \| "mark" }` |
| `POST /api/flac-check/scan` | check the songs not checked yet, in the background; `DELETE` stops it |
| `GET /api/tracks/:id/flac-check` | check one song now: verdict, note and its spectrogram (`picture`, 0–255 values, time across, pitch up) |
| `GET /api/tracks/:id/lyrics` | lyrics from LRCLIB, kept once found: `{ lyrics: { synced: [{ at, text }] \| null, plain, instrumental } \| null }` (`at` in ms). For a song not in the library, pass `title`, `artist`, `album`, `duration` |
| `GET /api/remote/listen` | Play on: a TV keeps this open (server-sent events: `hello`, `command`, `ping`) to be listed and take commands. Needs a device sign-in |
| `POST /api/remote/state` | the listening TV says what it's playing: `{ playing, track: { id, title, artist, album, cover, durationS, albumId } \| null, positionMs, shuffle, repeat, preview, upNext, volume: { level, max, fixed }, sleep: { mode: "minutes" \| "song" \| "album", endsInMs } \| null, onScreen }`; a song a guest added carries `by` |
| `POST /api/remote/guests` | turn on the listening TV's guest link, or get it if it's on: `{ path, expiresAt }`; `DELETE` ends it. The TV hears `{ action: "guests", link }` when it ends, and `{ action: "guest-add", trackId, by }` or `"guest-remove"` for each song |
| `GET /api/remote/players` | TVs listening now, with what they're playing: `{ players: [{ id, name, state, ageMs }] }` |
| `GET /api/remote/watch` | the same list as server-sent events (`players`, `ping`): sent at once, then whenever a TV connects, goes or changes what it's doing |
| `POST /api/remote/players/:id` | send a TV a command: `{ action: "play", trackIds, startId?, shuffle?, positionMs? }`, `{ action: "preview", song }`, `toggle`, `pause`, `resume`, `next`, `previous`, `seek` (`positionMs`), `shuffle` (`on`), `repeat` (`mode`), `jump` (`trackId`), `volume` (`level`, or `step`: 1 or -1), or `sleep` (`sleep`: minutes, `"song"`, `"album"` or `"off"`) |
| `GET /api/radio?seeds=&not=&count=` | keep the music going: up to `count` (20) of your playable songs that suit the songs in `seeds` (most recent first), leaving out `not` and anything played in the last 3 hours: `{ tracks }` |
| `POST /api/tracks/:id/flac-check/better` | look for a better copy of a flagged song; `.../keep` keeps the one it has |
| `GET /api/activity` | albums being made ready, ones waiting to retry, how many imports need you, and a running log |
| `GET /api/preferences` | server-wide choices; `PATCH` with `{ quality: "lossless" \| "hires" \| "compact", fallback: "next-best" \| "wait", discover: [{ id, on }] }` (Discover sections in order: new, picks, favourites, moment, forgotten, similar, charts) |
| `PATCH /api/me` | change your name; `POST /api/me/password` changes your password |
| `GET /api/scrobbling` | Last.fm and ListenBrainz connections (connect with `POST /api/scrobbling/listenbrainz` or `/lastfm/start`) |
| `GET /api/art/:kind/:hash/:size` | album and artist artwork, passed through from Deezer so browsers only talk to Lodestar |
| `GET /api/tracks/:id/stream` | the audio, with seeking |
| `GET /api/status` | what the worker is doing |

## Guests

People who scan the code on the TV add songs without an account. These routes need only a guest cookie, which works nowhere else, and are all a guest can reach. A link belongs to one TV and ends when it's turned off, the TV is signed out, the server restarts, or after 12 hours; the routes then answer 410 with `ended: true`.

| Route | |
|---|---|
| `POST /api/guest/join` | swap the code's token for the guest cookie: `{ token, name? }` |
| `GET /api/guest/now` | what that TV is playing and what's up next: `{ name, connected, playing, track, upNext, left }` (`left`: how many more songs this guest can add) |
| `GET /api/guest/songs?q=` | starred songs that are ready to play, up to 40; without `q`, a dozen at random |
| `POST /api/guest/songs/:id` | add one, to play next after other guests' songs. Five waiting per guest, 25 in all. Refused while the TV is quiet and showing something else |
| `DELETE /api/guest/songs/:id` | take back one you added |
| `GET /api/guest/art/:hash/:size` | album covers |

## Listening history and Stats

History brought in from other services counts for Stats only; it never stars anything. A listen from another service starting within five minutes of the same song counts once, and importing the same file twice adds nothing.

| Route | |
|---|---|
| `GET /api/history` | imports, totals per source, and the connected accounts' names |
| `POST /api/history/spotify` | the zip or a JSON file as the body, `X-Filename` header |
| `POST /api/history/lastfm` | `{ user, apiKey }`, either left out to use the scrobbling connection |
| `POST /api/history/listenbrainz` | `{ user }` |
| `DELETE /api/history/:id` | takes an import's listens back out |
| `GET /api/stats?period=30d\|year\|2024\|all&tz=Europe/London` | everything on the Stats page, including `facts.milestones` (round numbers reached in the period) |

## Setup and connections

Keys never go back to the browser: it only sees that one is saved and its last four characters. Details saved in the browser win over `.env`, which stays as a fallback.

| Route | |
|---|---|
| `GET /api/setup` | whether an account and the two connections still need setting up (no sign-in needed) |
| `GET /api/connections` | addresses, folder, category, and which keys are saved |
| `POST /api/connections/:kind/test` | test `infinidysk` or `prowlarr` details without saving; a blank key means the saved one |
| `PUT /api/connections/:kind` | test, then save if it works |

## Backups

These need a signed-in session, not the token, because a backup holds your account and keys.

| Route | |
|---|---|
| `GET /api/backups` | `{ items: [{ name, kind, at, size, stars, listens }], next, problem, sameDisk }`; `kind` is `nightly`, `manual`, `before-restore` or `uploaded` |
| `POST /api/backups` | back up now |
| `GET /api/backups/:name` | download one |
| `POST /api/backups/upload` | add a downloaded backup to the list (file as the body); it's checked first |
| `POST /api/backups/:name/restore` | go back to it: Lodestar restarts to finish, and `startedAt` in `GET /api/setup` changes once it has |

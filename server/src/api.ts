// The HTTP API for the website and the Android app, and the website itself. Every API route
// except /api/health, sign-in and the guest link (guests.ts) needs a session cookie or the token.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import {
  actingUser, changePassword, checkNewAccount, checkSignIn, clientAddress, createFirstAccount, endOtherSessions, endSession,
  endDevice, listDevices, noteFailure, publicUser, SESSION_COOKIE, SESSION_MAX_AGE_DAYS, sessionDevice, sessionUser, signedIn, signInLocked,
  startDeviceSession, startSession, userCount,
} from "./auth.ts";
import { BackupError, backUpNow, backupsView, download, restore, upload } from "./backups.ts";
import * as scrobbling from "./scrobble.ts";
import { blockCopy, CopyError, listCopies, lookAgain, unblockCopy, useCopy } from "./copies.ts";
import { adopt, confirmLookalike, ignoreImport, importsNeedingYou, listImports, rejectLookalike, removeImport, scanImports, uploadForAlbum, uploadLoose } from "./imports.ts";
import { importHealth, retryAlbum, retryImport } from "./importhealth.ts";
import { listLookalikes } from "./lookalikes.ts";
import { artistHistory } from "./memories.ts";
import * as deezer from "./catalog/deezer.ts";
import { config } from "./config.ts";
import * as connections from "./connections.ts";
import { HistoryError, historyTotals, importLastfm, importListenBrainz, importSpotify, listHistoryImports, recordOwnPlay, removeHistoryImport } from "./history.ts";
import { stats } from "./stats.ts";
import { lyricsFor } from "./lyrics.ts";
import * as playlists from "./playlists.ts";
import * as remote from "./remote.ts";
import { closeLink, guests, linkFor, openLink } from "./guests.ts";
import { artwork } from "./art.ts";
import { radio } from "./radio.ts";
import { spotlights } from "./spotlight.ts";
import { notePlaying, playGain, typicalGain } from "./level.ts";
import { discover, layout as discoverLayout, saveLayout as saveDiscoverLayout } from "./discover.ts";
import { expiredPage, latestApp, linkWorks, newDownloadLink, sendApk } from "./phoneapp.ts";
import { all, get, now, run, transaction, type AlbumRow, type TrackRow } from "./db.ts";
import * as dysk from "./infinidysk.ts";
import { log, message } from "./log.ts";
import { checkView, findBetter, FlacError, flacSummary, keepIt, saveFlacSettings, spectrumFor, startScan, stopScan, upgradeName } from "./flaccheck.ts";
import { suspicious, worthReplacing } from "./spectrum.ts";
import { albumStage, fallbackChoice, qualityChoice, recentEvents, tick, trackState, wantedAlbums } from "./worker.ts";

const MIME: Record<string, string> = {
  flac: "audio/flac", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg",
  oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", aif: "audio/aiff", aiff: "audio/aiff",
};

interface FileRow {
  track_id: string; path: string; format: string | null; bitrate: number | null; sample_rate: number | null; bit_depth: number | null; size: number | null;
  fc_verdict: string | null; fc_cutoff: number | null; fc_note: string | null; fc_upgrade: number;
  rg_gain: number | null; rg_peak: number | null;
}

function trackView(t: TrackRow, album?: AlbumRow) {
  const star = get<{ starred_at: number; removed_at: number | null }>("SELECT starred_at, removed_at FROM stars WHERE track_id = ?", t.id);
  const file = get<FileRow>("SELECT * FROM files WHERE track_id = ?", t.id);
  return {
    id: t.id, title: t.title, artist: t.artist_name, artistId: album?.artist_id ?? null, disc: t.disc, number: t.number,
    durationS: t.duration_s, albumId: t.album_id, album: album?.title, albumTrackCount: album?.track_count ?? null,
    cover: album?.cover ?? null,
    starred: Boolean(star && !star.removed_at), starredAt: star?.starred_at ?? null,
    state: star || file ? trackState(t.id) : null,
    stage: !file && star && !star.removed_at ? stageView(t.album_id) : null,
    quality: file ? { format: file.format, bitrate: file.bitrate, sampleRate: file.sample_rate, bitDepth: file.bit_depth } : null,
    // dB to play it at for even volume; songs not measured yet get your library's typical level.
    gain: file ? playGain(file.rg_gain, file.rg_peak) ?? typicalGain() : null,
    // The FLAC check, only when it found something.
    check: file && suspicious(file.fc_verdict) ? { ...checkView(file)!, upgrade: upgradeName(file.fc_upgrade) } : null,
    // Below the quality you chose, and whether Lodestar is looking for better (Your stars, Quality).
    short: file ? shortOfQuality(file) : false,
    upgrade: file ? upgradeName(file.fc_upgrade) : null,
  };
}

// A copy that falls short of the quality you chose: not FLAC when you asked for lossless or
// hi-res, or a FLAC the check says was made from an MP3 or AAC. Choosing compact, anything goes.
function shortOfQuality(file: FileRow): boolean {
  if (qualityChoice() === "compact") return false;
  return (file.format ?? "").toLowerCase() !== "flac" || worthReplacing(file.fc_verdict);
}

// The friendly part of what the worker is doing for a song's album (the Activity panel has the rest).
function stageView(albumId: string) {
  const s = albumStage(albumId);
  if (!s) return null;
  return { stage: s.stage, format: s.format ?? null, hires: Boolean(s.hires), progress: s.progress ?? null };
}

function albumView(a: AlbumRow) {
  return {
    id: a.id, title: a.title, artist: a.artist_name, artistId: a.artist_id, type: a.record_type, year: a.year,
    cover: a.cover, trackCount: a.track_count, durationS: a.duration_s,
  };
}

function star(trackIds: string[]) {
  transaction(() => {
    for (const id of trackIds)
      run(`INSERT INTO stars (track_id, starred_at, removed_at) VALUES (?, ?, NULL)
           ON CONFLICT(track_id) DO UPDATE SET removed_at = NULL,
             starred_at = CASE WHEN stars.removed_at IS NULL THEN stars.starred_at ELSE excluded.starred_at END`, id, now());
  });
  // Start finding straight away instead of waiting for the next worker round.
  void tick().catch((e) => log.warn(`Worker: ${message(e)}`));
}

export const app = new Hono();

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
});

app.onError((error, c) => {
  if (error instanceof CopyError) return c.json({ error: error.message }, error.status);
  if (error instanceof playlists.PlaylistError) return c.json({ error: error.message }, error.status);
  if (error instanceof BackupError) return c.json({ error: error.message }, error.status);
  if (error instanceof HistoryError) return c.json({ error: error.message }, 400);
  log.warn(`${c.req.method} ${c.req.path}: ${message(error)}`);
  return c.json({ error: message(error) }, 500);
});

app.get("/api/health", async (c) => {
  const dyskVersion = await dysk.version().catch(() => null);
  return c.json({ ok: true, infinidysk: dyskVersion });
});

// Whether this Lodestar still needs its first account and its connections (the welcome
// screens ask for them). Only yes/no answers: nothing here needs a sign-in.
// startedAt lets Settings see that a restore's restart has happened.
const startedAt = Date.now();
app.get("/api/setup", (c) => c.json({ needsAccount: userCount() === 0, connected: connections.ready(), startedAt }));

app.post("/api/register", async (c) => {
  if (userCount() > 0) return c.json({ error: "This Lodestar already has an account. Sign in instead." }, 403);
  const body = await c.req.json<{ name?: string; username?: string; password?: string }>().catch(() => ({}) as Record<string, string>);
  const problem = checkNewAccount(body);
  if (problem) return c.json({ error: problem }, 400);
  const user = await createFirstAccount(String(body.name), String(body.username), String(body.password));
  if (!user) return c.json({ error: "This Lodestar already has an account. Sign in instead." }, 403);
  log.info(`Account created for ${user.username}`);
  startSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

app.post("/api/session", async (c) => {
  const address = clientAddress(c);
  if (signInLocked(address)) return c.json({ error: "Too many wrong tries. Wait a few minutes, then try again." }, 429);
  const body = await c.req.json<{ username?: string; password?: string }>().catch(() => ({}) as Record<string, string>);
  const user = body.username && body.password ? await checkSignIn(String(body.username), String(body.password)) : null;
  if (!user) {
    noteFailure(address);
    return c.json({ error: "That username and password don't match" }, 401);
  }
  startSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

// The phone app by QR code: the link Settings makes is the permission, so no sign-in here.
app.get("/api/app/get/:token", (c) => linkWorks(c.req.param("token")) ? sendApk(c) : expiredPage(c));

// Guests adding songs to the TV's queue: the code on the TV is the permission (see guests.ts).
app.route("/api/guest", guests);

app.use("/api/*", async (c, next) => {
  if (!signedIn(c)) return c.json({ error: "Unauthorised" }, 401);
  await next();
});

app.get("/api/session", (c) => {
  const user = sessionUser(c);
  return c.json({ user: user ? publicUser(user) : null });
});

app.delete("/api/session", (c) => {
  endSession(c);
  return c.json({ ok: true });
});

// ---- Devices signed in from the phone (a TV scans a code; the phone approves it here).
// Only a signed-in person can add one, not the scripts token, since the device acts as them.
app.post("/api/devices", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on this device first" }, 403);
  const body = await c.req.json<{ name?: unknown }>().catch(() => ({}) as { name?: unknown });
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) return c.json({ error: "Give the device a name" }, 400);
  const session = startDeviceSession(user.id, name);
  log.info(`${user.username} signed in ${name}`);
  return c.json({ cookie: SESSION_COOKIE, session, maxAgeDays: SESSION_MAX_AGE_DAYS, user: publicUser(user) });
});

app.get("/api/devices", (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ devices: [] });
  return c.json({ devices: listDevices(user.id) });
});

app.delete("/api/devices/:id", (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on this device first" }, 403);
  if (!endDevice(user.id, c.req.param("id"))) return c.json({ error: "That device isn't signed in" }, 404);
  return c.json({ ok: true });
});

app.get("/api/search", async (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) return c.json({ tracks: [], albums: [], artists: [] });
  const results = await deezer.search(q, 15);
  // Mark songs you've already starred.
  const starred = new Set(all<{ track_id: string }>("SELECT track_id FROM stars WHERE removed_at IS NULL").map((r) => r.track_id));
  return c.json({ ...results, tracks: results.tracks.map((t) => ({ ...t, starred: starred.has(t.id) })) });
});

app.get("/api/albums/:id", async (c) => {
  const album = await deezer.loadAlbum(c.req.param("id"));
  // When nothing could be found yet: why, and when Lodestar looks again.
  const search = get<{ next_try_at: number | null; note: string | null }>("SELECT next_try_at, note FROM album_search WHERE album_id = ?", album.id);
  const waiting = search?.next_try_at && search.next_try_at > now() ? { note: search.note, retryAt: search.next_try_at } : null;
  return c.json({ ...albumView(album), waiting, tracks: deezer.albumTracks(album.id).map((t) => trackView(t, album)) });
});

// Copies of an album: list (fresh=1 searches again), choose one, block or unblock one.
app.get("/api/albums/:id/copies", async (c) => c.json(await listCopies(c.req.param("id"), c.req.query("fresh") === "1")));
app.post("/api/albums/:id/copies/:copy/use", async (c) => {
  await useCopy(c.req.param("id"), c.req.param("copy"));
  return c.json({ ok: true });
});
app.post("/api/albums/:id/copies/:copy/block", async (c) => {
  await blockCopy(c.req.param("id"), c.req.param("copy"));
  return c.json({ ok: true });
});
app.delete("/api/albums/:id/copies/:copy/block", async (c) => {
  await unblockCopy(c.req.param("id"), c.req.param("copy"));
  return c.json({ ok: true });
});
// NZBs you bring yourself: for one album (replacing its copy), or loose for Lodestar to
// work out. The file is sent as the request body; its name in X-Filename.
const nzbBody = async (c: { req: { header: (n: string) => string | undefined; text: () => Promise<string> } }) => {
  if (Number(c.req.header("content-length") ?? 0) > 26 * 1024 * 1024) throw new CopyError("That NZB is too big (over 25 MB)");
  const raw = c.req.header("x-filename");
  return { text: await c.req.text(), name: raw ? decodeURIComponent(raw).slice(0, 300) : null };
};
app.post("/api/albums/:id/nzb", async (c) => {
  const { text, name } = await nzbBody(c);
  await uploadForAlbum(c.req.param("id"), text, name);
  return c.json({ ok: true });
});
app.get("/api/imports", (c) => c.json({ items: listImports(), lookalikes: listLookalikes() }));
app.post("/api/lookalikes/:id/yes", async (c) => c.json(await confirmLookalike(Number(c.req.param("id")))));
app.post("/api/lookalikes/:id/no", async (c) => { await rejectLookalike(Number(c.req.param("id"))); return c.json({ ok: true }); });
app.post("/api/imports/nzb", async (c) => {
  const { text, name } = await nzbBody(c);
  return c.json({ id: await uploadLoose(text, name) });
});
app.post("/api/imports/:id/adopt", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { albumId?: string; tracks?: unknown };
  if (!body.albumId) return c.json({ error: "Which album is it?" }, 400);
  const tracks = Array.isArray(body.tracks) ? body.tracks.filter((t): t is string => typeof t === "string").slice(0, 500) : undefined;
  await adopt(c.req.param("id"), body.albumId, { chosen: true, tracks });
  return c.json({ ok: true });
});
// Which copies and imports failed, why, and another go at them.
app.get("/api/imports/health", (c) => c.json(importHealth()));
app.post("/api/imports/:id/retry", async (c) => c.json({ id: await retryImport(c.req.param("id")) }));
app.post("/api/albums/:id/retry", (c) => { retryAlbum(c.req.param("id")); return c.json({ ok: true }); });
app.post("/api/imports/:id/ignore", (c) => { ignoreImport(c.req.param("id")); return c.json({ ok: true }); });
app.delete("/api/imports/:id", async (c) => { await removeImport(c.req.param("id")); return c.json({ ok: true }); });

app.post("/api/albums/:id/look-again", async (c) => {
  await lookAgain(c.req.param("id"));
  return c.json({ ok: true });
});

// With your listening history for them, when there is some: since when, how much, milestones.
app.get("/api/artists/:id", async (c) => {
  const artist = await deezer.artist(c.req.param("id"));
  return c.json({ ...artist, history: artistHistory(artist.name) });
});

app.post("/api/tracks/:id/star", async (c) => {
  const track = await deezer.loadTrack(c.req.param("id"));
  star([track.id]);
  const album = get<AlbumRow>("SELECT * FROM albums WHERE id = ?", track.album_id);
  return c.json(trackView(track, album));
});

// Several songs at once (Discover's "Star all"), up to 100.
app.post("/api/tracks/star", async (c) => {
  const body = await c.req.json<{ ids?: unknown }>().catch(() => ({} as { ids?: unknown }));
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string"))].slice(0, 100) : [];
  if (!ids.length) return c.json({ error: "No songs to star" }, 400);
  const starredIds: string[] = [];
  for (const id of ids) {
    try { starredIds.push((await deezer.loadTrack(id)).id); }
    catch (e) { log.warn(`Couldn't star ${id}: ${message(e)}`); }
  }
  star(starredIds);
  return c.json({ starred: starredIds });
});

app.post("/api/albums/:id/star", async (c) => {
  const album = await deezer.loadAlbum(c.req.param("id"));
  const tracks = deezer.albumTracks(album.id);
  star(tracks.map((t) => t.id));
  return c.json({ ...albumView(album), tracks: tracks.map((t) => trackView(t, album)) });
});

// Unstarring keeps the song's file. The reply carries the moment it happened ("removedAt"), so
// Undo can put back exactly those stars, with their original dates.
app.delete("/api/tracks/:id/star", (c) => {
  const id = deezer.dzId(c.req.param("id"));
  const at = now();
  run("UPDATE stars SET removed_at = ? WHERE track_id = ? AND removed_at IS NULL", at, id);
  return c.json({ id, starred: false, removedAt: at });
});

app.delete("/api/albums/:id/star", (c) => {
  const id = deezer.dzId(c.req.param("id"));
  const at = now();
  run("UPDATE stars SET removed_at = ? WHERE removed_at IS NULL AND track_id IN (SELECT id FROM tracks WHERE album_id = ?)", at, id);
  return c.json({ id, starred: false, removedAt: at });
});

// Undo: puts back the stars an unstar removed at that moment. Stars changed since are left alone.
app.post("/api/stars/restore", async (c) => {
  const body = await c.req.json<{ trackIds?: unknown; removedAt?: unknown }>().catch(() => ({} as { trackIds?: unknown; removedAt?: unknown }));
  const at = body.removedAt;
  const ids = Array.isArray(body.trackIds) ? body.trackIds.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
  if (typeof at !== "number" || !Number.isFinite(at) || ids.length === 0) return c.json({ error: "Nothing to undo" }, 400);
  let restored = 0;
  transaction(() => {
    for (const id of ids) restored += Number(run("UPDATE stars SET removed_at = NULL WHERE track_id = ? AND removed_at = ?", deezer.dzId(id), at).changes);
  });
  if (restored > 0) void tick().catch((e) => log.warn(`Worker: ${message(e)}`));
  return c.json({ restored });
});

function listenFor(trackId: string, startedAt?: number): scrobbling.Listen | null {
  const t = get<TrackRow & { album_title: string | null }>(
    "SELECT t.*, a.title AS album_title FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id = ?", trackId);
  if (!t) return null;
  // The phone app sends plays made offline once it has signal again, so a start time can be
  // days old. Up to 14 days is kept as it was (Last.fm's own limit); anything odder is now.
  const seconds = Math.floor(Date.now() / 1000);
  const started = startedAt && startedAt > seconds - 14 * 24 * 3600 && startedAt <= seconds + 60 ? Math.min(Math.floor(startedAt), seconds) : seconds;
  return { artist: t.artist_name, title: t.title, album: t.album_title, durationS: t.duration_s, isrc: t.isrc, startedAt: started };
}

// The player says when a song starts, for "now playing" on Last.fm and ListenBrainz.
app.post("/api/tracks/:id/now-playing", (c) => {
  const listen = listenFor(deezer.dzId(c.req.param("id")));
  const user = actingUser(c);
  notePlaying(listen?.durationS ?? null);
  if (listen && user) scrobbling.nowPlaying(user.id, listen);
  return c.json({ ok: true });
});

// A listen counts once a song has played for half its length or four minutes (Last.fm's rule).
// It feeds the home page and is scrobbled.
app.post("/api/tracks/:id/played", async (c) => {
  const id = deezer.dzId(c.req.param("id"));
  const body = await c.req.json<{ startedAt?: number }>().catch(() => ({}) as { startedAt?: number });
  const listen = listenFor(id, body.startedAt);
  if (!listen) return c.json({ error: "Unknown song" }, 404);
  run("INSERT INTO plays (track_id, played_at) VALUES (?, ?)", id, listen.startedAt * 1000);
  recordOwnPlay(id, listen.startedAt, listen.artist, listen.title, listen.album, listen.durationS);
  const user = actingUser(c);
  if (user) scrobbling.scrobble(user.id, listen);
  return c.json({ ok: true });
});

// ---------- Your account
app.patch("/api/me", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on the website to change your account" }, 403);
  const body = await c.req.json<{ name?: string }>().catch(() => ({}) as { name?: string });
  const name = String(body.name ?? "").trim();
  if (!name || name.length > 40) return c.json({ error: "Your name can be up to 40 characters." }, 400);
  run("UPDATE users SET name = ? WHERE id = ?", name, user.id);
  return c.json({ user: publicUser({ ...user, name }) });
});

app.post("/api/me/password", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on the website to change your password" }, 403);
  const address = clientAddress(c);
  if (signInLocked(address)) return c.json({ error: "Too many wrong tries. Wait a few minutes, then try again." }, 429);
  const body = await c.req.json<{ current?: string; next?: string }>().catch(() => ({}) as Record<string, string>);
  const problem = await changePassword(user, String(body.current ?? ""), String(body.next ?? ""));
  if (problem) {
    if (problem.startsWith("Your current")) noteFailure(address);
    return c.json({ error: problem }, 400);
  }
  const signedOut = endOtherSessions(c, user.id);
  return c.json({ ok: true, signedOut });
});

app.post("/api/me/sign-out-others", (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on the website first" }, 403);
  return c.json({ signedOut: endOtherSessions(c, user.id) });
});

// ---------- Scrobbling
app.get("/api/scrobbling", (c) => {
  const user = actingUser(c);
  return c.json(user ? scrobbling.status(user.id) : { listenbrainz: { connected: false }, lastfm: { connected: false }, waiting: 0 });
});

app.post("/api/scrobbling/listenbrainz", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on the website first" }, 403);
  const body = await c.req.json<{ token?: string }>().catch(() => ({}) as { token?: string });
  const token = String(body.token ?? "").trim();
  if (!/^[A-Za-z0-9-]{20,80}$/.test(token)) return c.json({ error: "That doesn't look like a ListenBrainz token" }, 400);
  try {
    await scrobbling.connectListenBrainz(user.id, token);
  } catch (e) {
    return c.json({ error: message(e) }, 400);
  }
  return c.json(scrobbling.status(user.id));
});

app.post("/api/scrobbling/lastfm/start", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Sign in on the website first" }, 403);
  const body = await c.req.json<{ apiKey?: string; secret?: string; origin?: string }>().catch(() => ({}) as Record<string, string>);
  const origin = String(body.origin ?? "");
  if (!/^https?:\/\/[^/\s]+$/.test(origin)) return c.json({ error: "Missing the site's address" }, 400);
  try {
    return c.json({ url: scrobbling.startLastfm(user.id, String(body.apiKey ?? "").trim(), String(body.secret ?? "").trim(), origin) });
  } catch (e) {
    return c.json({ error: message(e) }, 400);
  }
});

// Last.fm sends you back here after you allow Lodestar.
app.get("/api/scrobbling/lastfm/callback", async (c) => {
  const user = sessionUser(c);
  const token = c.req.query("token");
  if (!user || !token) return c.redirect("/settings?lastfm=failed#scrobbling");
  try {
    await scrobbling.finishLastfm(user.id, token);
    return c.redirect("/settings?lastfm=connected#scrobbling");
  } catch (e) {
    log.warn(`Last.fm sign-in: ${message(e)}`);
    return c.redirect("/settings?lastfm=failed#scrobbling");
  }
});

app.delete("/api/scrobbling/:service", (c) => {
  const user = sessionUser(c);
  const service = c.req.param("service");
  if (!user) return c.json({ error: "Sign in on the website first" }, 403);
  if (service !== "lastfm" && service !== "listenbrainz") return c.json({ error: "Unknown service" }, 404);
  scrobbling.disconnect(user.id, service);
  return c.json(scrobbling.status(user.id));
});

const albumById = (id: string) => get<AlbumRow>("SELECT * FROM albums WHERE id = ?", id);

function starredOn(albumId: string) {
  const album = albumById(albumId);
  const tracks = all<TrackRow>(
    `SELECT t.* FROM tracks t JOIN stars s ON s.track_id = t.id
     WHERE t.album_id = ? AND s.removed_at IS NULL ORDER BY t.disc, t.number`, albumId);
  return { album, tracks };
}

// The home page: the album to jump back into, your newest stars and what you play most.
app.get("/api/home", (c) => {
  const last = get<{ album_id: string }>(
    "SELECT t.album_id FROM plays p JOIN tracks t ON t.id = p.track_id ORDER BY p.played_at DESC LIMIT 1")
    ?? get<{ album_id: string }>(
    "SELECT t.album_id FROM stars s JOIN tracks t ON t.id = s.track_id WHERE s.removed_at IS NULL ORDER BY s.starred_at DESC LIMIT 1");
  let jumpBackIn = null;
  if (last) {
    const { album, tracks } = starredOn(last.album_id);
    if (album) jumpBackIn = { ...albumView(album), starred: tracks.map((t) => trackView(t, album)) };
  }

  // One entry per album, newest star first: a whole album shows as the album, a few songs from
  // one album show once with how many, and a lone song shows as that song.
  const stars = all<TrackRow & { starred_at: number }>(
    `SELECT t.*, s.starred_at FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE s.removed_at IS NULL ORDER BY s.starred_at DESC LIMIT 300`);
  const counts = new Map(all<{ album_id: string; n: number }>(
    `SELECT t.album_id, COUNT(*) AS n FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE s.removed_at IS NULL GROUP BY t.album_id`).map((r) => [r.album_id, r.n]));
  const recentlyStarred: unknown[] = [];
  const seenAlbums = new Set<string>();
  for (const t of stars) {
    if (recentlyStarred.length >= 12) break;
    if (seenAlbums.has(t.album_id)) continue;
    seenAlbums.add(t.album_id);
    const album = albumById(t.album_id);
    const n = counts.get(t.album_id) ?? 1;
    const whole = album && (album.track_count ?? 0) > 2 && n === album.track_count;
    if (whole) recentlyStarred.push({ kind: "album", ...albumView(album) });
    else if (album && n > 1) recentlyStarred.push({ kind: "songs", songs: n, ...albumView(album) });
    else recentlyStarred.push({ kind: "track", ...trackView(t, album) });
  }

  const onRepeat = all<TrackRow>(
    `SELECT t.* FROM plays p JOIN tracks t ON t.id = p.track_id WHERE p.played_at > ?
     GROUP BY t.id ORDER BY COUNT(*) DESC, MAX(p.played_at) DESC LIMIT 6`, now() - 30 * 24 * 3600 * 1000,
  ).map((t) => trackView(t, albumById(t.album_id)));

  // The website's banner; the phone app still reads jumpBackIn.
  return c.json({ jumpBackIn, spotlights: spotlights(), recentlyStarred, onRepeat });
});

app.get("/api/library", (c) => {
  const rows = all<TrackRow & { starred_at: number }>(
    `SELECT t.*, s.starred_at FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE s.removed_at IS NULL ORDER BY s.starred_at DESC`,
  );
  const albums = new Map<string, AlbumRow | undefined>();
  const tracks = rows.map((t) => {
    if (!albums.has(t.album_id)) albums.set(t.album_id, get<AlbumRow>("SELECT * FROM albums WHERE id = ?", t.album_id));
    return trackView(t, albums.get(t.album_id));
  });
  return c.json({ tracks, importsNeedingYou: importsNeedingYou() });
});

// Playlists made from your stars. They list song ids; /api/library has the songs themselves.
app.get("/api/playlists", (c) => c.json({ playlists: playlists.listPlaylists() }));
app.post("/api/playlists", async (c) => c.json(playlists.createPlaylist(await c.req.json().catch(() => ({})))));
app.patch("/api/playlists/:id", async (c) => c.json(playlists.changePlaylist(Number(c.req.param("id")), await c.req.json().catch(() => ({})))));
app.delete("/api/playlists/:id", (c) => { playlists.deletePlaylist(Number(c.req.param("id"))); return c.json({ ok: true }); });
app.post("/api/playlists/:id/restore", (c) => c.json(playlists.restorePlaylist(Number(c.req.param("id")))));
app.post("/api/playlists/:id/songs", async (c) => c.json(playlists.addSongs(Number(c.req.param("id")), await c.req.json().catch(() => ({})))));
app.delete("/api/playlists/:id/songs/:track", (c) => c.json(playlists.removeSong(Number(c.req.param("id")), deezer.dzId(c.req.param("track")))));

// Artwork, passed through from Deezer (see art.ts).
app.get("/api/art/:kind{cover|artist}/:hash{[0-9a-f]{32}}/:size{56|120|250|500|1000}", (c) => {
  const { kind, hash, size } = c.req.param();
  return artwork(kind, hash, size);
});

// Settings that belong to the server rather than one browser.
const preferences = () => ({ quality: qualityChoice(), fallback: fallbackChoice(), discover: discoverLayout() });
const setSetting = (key: string, value: string) =>
  run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
app.get("/api/preferences", (c) => c.json(preferences()));
app.patch("/api/preferences", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { quality?: string; fallback?: string; discover?: unknown };
  if (body.quality !== undefined && !["lossless", "hires", "compact"].includes(body.quality)) return c.json({ error: "Unknown quality choice" }, 400);
  if (body.fallback !== undefined && !["next-best", "wait"].includes(body.fallback)) return c.json({ error: "Unknown fallback choice" }, 400);
  if (body.quality !== undefined) setSetting("quality", body.quality);
  if (body.fallback !== undefined) setSetting("quality_fallback", body.fallback);
  if (body.discover !== undefined) {
    try { saveDiscoverLayout(body.discover); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  }
  return c.json(preferences());
});

// The FLAC check: its settings, the library check, and one song's picture.
const flacError = (e: unknown) => {
  if (e instanceof FlacError) return { error: e.message, status: e.status };
  throw e;
};
app.get("/api/flac-check", (c) => c.json(flacSummary()));
app.patch("/api/flac-check", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { on?: unknown; action?: unknown };
  try { saveFlacSettings(body); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  return c.json(flacSummary());
});
app.post("/api/flac-check/scan", (c) => { startScan(); return c.json(flacSummary()); });
app.delete("/api/flac-check/scan", (c) => { stopScan(); return c.json(flacSummary()); });
// Keep the music going: more of your songs like the ones just played (see radio.ts).
// seeds and not are comma-separated song ids.
app.get("/api/radio", async (c) => {
  const ids = (name: string) => (c.req.query(name) ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 500);
  const found = await radio(ids("seeds").slice(0, 10), ids("not"), Math.min(50, Number(c.req.query("count")) || 20));
  const albums = new Map<string, AlbumRow | undefined>();
  const tracks = found.map((id) => get<TrackRow>("SELECT * FROM tracks WHERE id = ?", id)).filter((t): t is TrackRow => Boolean(t)).map((t) => {
    if (!albums.has(t.album_id)) albums.set(t.album_id, get<AlbumRow>("SELECT * FROM albums WHERE id = ?", t.album_id));
    return trackView(t, albums.get(t.album_id));
  });
  return c.json({ tracks });
});

// Play on: TVs listen here for commands from your phone (see remote.ts).
app.get("/api/remote/listen", (c) => remote.listen(c, linkFor));
app.get("/api/remote/watch", (c) => remote.watch(c));
app.post("/api/remote/state", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  return remote.saveState(c, body) ? c.json({ ok: true }) : c.json({ error: "Not listening" }, 409);
});
app.get("/api/remote/players", (c) => {
  const user = sessionUser(c);
  return c.json({ players: user ? remote.listPlayers(user.id) : [] });
});
app.post("/api/remote/players/:id", async (c) => {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Only a signed-in device can do that" }, 403);
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const problem = await remote.command(user.id, c.req.param("id"), body);
  return problem ? c.json({ error: problem }, 404) : c.json({ ok: true });
});

// The TV's guest link: on (or as it was, if it's on already) and off. Only a TV that's listening
// can have one, and only its own.
app.post("/api/remote/guests", (c) => {
  const device = sessionDevice(c);
  if (!device || !remote.playerById(device.id)) return c.json({ error: "This TV isn't connected to Lodestar just now. Try again in a moment." }, 409);
  return c.json(openLink(device.id));
});
app.delete("/api/remote/guests", (c) => {
  const device = sessionDevice(c);
  if (device) closeLink(device.id);
  return c.json({ ok: true });
});

// Lyrics for a song, time-synced where LRCLIB has them. A song that isn't in the library yet (a
// preview) is looked up by the title, artist, album and duration the app sends.
app.get("/api/tracks/:id/lyrics", async (c) => {
  const id = deezer.dzId(c.req.param("id"));
  const row = get<{ title: string; artist: string; album: string | null; duration_s: number | null }>(
    "SELECT t.title, t.artist_name AS artist, a.title AS album, t.duration_s FROM tracks t LEFT JOIN albums a ON a.id = t.album_id WHERE t.id = ?", id);
  const q = (k: string) => c.req.query(k)?.trim() || null;
  const song = row
    ? { title: row.title, artist: row.artist, album: row.album, durationS: row.duration_s }
    : { title: q("title") ?? "", artist: q("artist") ?? "", album: q("album"), durationS: Number(q("duration")) || null };
  if (!song.title || !song.artist) return c.json({ error: "Not found" }, 404);
  const lyrics = await lyricsFor(row ? id : `${song.artist.toLowerCase()}|${song.title.toLowerCase()}`, song);
  return c.json({ lyrics });
});

app.get("/api/tracks/:id/flac-check", async (c) => {
  try { return c.json(await spectrumFor(deezer.dzId(c.req.param("id")))); }
  catch (e) { const r = flacError(e); return c.json({ error: r.error }, r.status); }
});
app.post("/api/tracks/:id/flac-check/better", (c) => {
  try { findBetter(deezer.dzId(c.req.param("id"))); return c.json({ ok: true }); }
  catch (e) { const r = flacError(e); return c.json({ error: r.error }, r.status); }
});
app.post("/api/tracks/:id/flac-check/keep", (c) => {
  try { keepIt(deezer.dzId(c.req.param("id"))); return c.json({ ok: true }); }
  catch (e) { const r = flacError(e); return c.json({ error: r.error }, r.status); }
});

// Discover: music picked from your stars and listening, in the sections you chose.
app.get("/api/discover", async (c) => c.json(await discover(c.req.query("tz"))));

// A song's 30-second preview, passed through so the browser only talks to Lodestar.
app.get("/api/preview/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^dz:\d+$/.test(id)) return c.json({ error: "No preview for this song" }, 404);
  try {
    const url = await deezer.previewUrl(id);
    if (!url) return c.json({ error: "No preview for this song" }, 404);
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) return c.json({ error: "No preview for this song" }, 404);
    return new Response(response.body, { headers: {
      "Content-Type": response.headers.get("content-type") ?? "audio/mpeg",
      ...(response.headers.get("content-length") ? { "Content-Length": response.headers.get("content-length")! } : {}),
      "Cache-Control": "private, max-age=3600",
    } });
  } catch {
    return c.json({ error: "No preview for this song" }, 404);
  }
});

// InfiniDysk and Prowlarr. Keys never come back: only whether one is saved and how it ends.
// A key left blank when testing or saving keeps the one already saved.
const KINDS = ["infinidysk", "prowlarr"] as const;
type Kind = typeof KINDS[number];
const kindOf = (value: string): Kind | null => (KINDS as readonly string[]).includes(value) ? value as Kind : null;
const testOne = (kind: Kind, body: Record<string, unknown>) => kind === "infinidysk"
  ? connections.testDysk(connections.withSavedKeys("infinidysk", body))
  : connections.testProwlarr(connections.withSavedKeys("prowlarr", body));

app.get("/api/connections", (c) => c.json(connections.publicView()));
app.post("/api/connections/:kind/test", async (c) => {
  const kind = kindOf(c.req.param("kind"));
  if (!kind) return c.json({ error: "Unknown connection" }, 404);
  return c.json(await testOne(kind, await c.req.json().catch(() => ({}))));
});
app.put("/api/connections/:kind", async (c) => {
  const kind = kindOf(c.req.param("kind"));
  if (!kind) return c.json({ error: "Unknown connection" }, 404);
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const result = await testOne(kind, body);
  if (!result.ok) return c.json({ saved: false, result, ...connections.publicView() });
  if (kind === "infinidysk") connections.save("infinidysk", connections.withSavedKeys("infinidysk", body));
  else connections.save("prowlarr", connections.withSavedKeys("prowlarr", body));
  log.info(`Connection saved: ${kind}`);
  // Anything starred while waiting for setup can start now.
  void tick().catch((e) => log.warn(`Worker: ${message(e)}`));
  if (kind === "infinidysk") void scanImports().catch((e) => log.warn(`Import scan: ${message(e)}`));
  return c.json({ saved: true, result, ...connections.publicView() });
});

// ---------- Backups
//
// They hold your account and the keys to your other services, so only a signed-in person can
// touch them, not the scripts token.
app.use("/api/backups/*", async (c, next) => {
  if (!sessionUser(c)) return c.json({ error: "Sign in first" }, 403);
  await next();
});
app.get("/api/backups", async (c) => c.json(await backupsView()));
app.post("/api/backups", async (c) => c.json(await backUpNow()));
app.post("/api/backups/upload", async (c) => c.json(await upload(c.req.raw.body)));
app.get("/api/backups/:name", async (c) => {
  const name = c.req.param("name");
  const file = await download(name);
  return new Response(file.stream, { headers: {
    "Content-Type": "application/gzip", "Content-Length": String(file.size),
    "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store",
  } });
});
app.post("/api/backups/:name/restore", async (c) => {
  const result = await restore(c.req.param("name"));
  // Once the answer is on its way, stop like Docker would ask us to; the next start swaps it in.
  setTimeout(() => process.kill(process.pid, "SIGTERM"), 300);
  return c.json(result);
});

// ---------- Listening history and Stats

// What's been imported, and which accounts are already connected (names only, never keys).
app.get("/api/history", (c) => {
  const user = actingUser(c);
  const accounts = user ? scrobbling.historyAccounts(user.id) : { lastfm: null, listenbrainz: null };
  return c.json({
    imports: listHistoryImports(), totals: historyTotals(),
    accounts: { lastfm: accounts.lastfm ? { user: accounts.lastfm.user } : null, listenbrainz: accounts.listenbrainz ? { user: accounts.listenbrainz.user } : null },
  });
});
app.post("/api/history/spotify", async (c) => {
  if (Number(c.req.header("content-length") ?? 0) > 300 * 1024 * 1024) throw new HistoryError("That file is too big (over 300 MB)");
  const raw = c.req.header("x-filename");
  const name = raw ? decodeURIComponent(raw).slice(0, 200) : "Spotify history";
  return c.json({ id: importSpotify(name, Buffer.from(await c.req.arrayBuffer())) });
});
app.post("/api/history/lastfm", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { user?: string; apiKey?: string };
  const user = actingUser(c);
  const saved = user ? scrobbling.historyAccounts(user.id).lastfm : null;
  return c.json({ id: await importLastfm(String(body.user || saved?.user || ""), String(body.apiKey || saved?.apiKey || "")) });
});
app.post("/api/history/listenbrainz", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { user?: string };
  const user = actingUser(c);
  const saved = user ? scrobbling.historyAccounts(user.id).listenbrainz : null;
  const name = String(body.user || saved?.user || "");
  // The token only helps with rate limits; it's used just for the connected account.
  return c.json({ id: await importListenBrainz(name, saved && saved.user.toLowerCase() === name.toLowerCase() ? saved.token : null) });
});
app.delete("/api/history/:id", (c) => { removeHistoryImport(Number(c.req.param("id"))); return c.json({ ok: true }); });

app.get("/api/stats", async (c) => c.json(await stats(c.req.query("period") ?? "year", c.req.query("tz"))));

// What's happening in the background: albums being made ready, ones waiting to be tried
// again, and a running log.
app.get("/api/activity", (c) => {
  const albumOf = (id: string) => get<AlbumRow>("SELECT * FROM albums WHERE id = ?", id);
  const working = wantedAlbums().map((id) => {
    const album = albumOf(id);
    const songs = get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM stars s JOIN tracks t ON t.id = s.track_id LEFT JOIN files f ON f.track_id = t.id
       WHERE t.album_id = ? AND s.removed_at IS NULL AND (f.track_id IS NULL OR f.fc_upgrade = 1)`, id)?.n ?? 0;
    const search = get<{ next_try_at: number | null; note: string | null }>("SELECT next_try_at, note FROM album_search WHERE album_id = ?", id);
    const tried = get<{ n: number }>("SELECT COUNT(*) AS n FROM grabs WHERE album_id = ?", id)?.n ?? 0;
    const later = search?.next_try_at && search.next_try_at > now() ? { retryAt: search.next_try_at, note: search.note } : null;
    return {
      albumId: id, title: album?.title ?? id, artist: album?.artist_name ?? "", cover: album?.cover ?? null,
      songs, tried, later, stage: later ? null : albumStage(id) ?? { stage: "waiting", since: now() },
    };
  });
  const events = recentEvents().slice(-80).reverse().map((e) => {
    const album = albumOf(e.albumId);
    return { ...e, title: album?.title ?? "", artist: album?.artist_name ?? "", cover: album?.cover ?? null };
  });
  return c.json({ working, events, importsNeedingYou: importsNeedingYou() });
});

// What the worker is doing, for the admin page and for troubleshooting.
app.get("/api/status", (c) => c.json({
  grabs: all("SELECT id, album_id, release, indexer, status, error, nzo_id, created_at, updated_at FROM grabs ORDER BY id DESC LIMIT 50"),
  searches: all("SELECT album_id, searched_at, next_try_at, note, json_array_length(candidates) AS candidates FROM album_search ORDER BY searched_at DESC LIMIT 50"),
}));

// Streams a song's file with seeking (HTTP range requests). Players send ?token= here.
app.get("/api/tracks/:id/stream", async (c) => {
  const id = deezer.dzId(c.req.param("id"));
  const file = get<FileRow>("SELECT * FROM files WHERE track_id = ?", id);
  if (!file) return c.json({ error: "That song isn't ready yet" }, 404);
  let size: number;
  try {
    size = (await stat(file.path)).size;
  } catch {
    return c.json({ error: "The song's file is missing from InfiniDysk" }, 410);
  }
  const ext = file.path.split(".").pop()!.toLowerCase();
  const headers: Record<string, string> = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  const range = c.req.header("range")?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = size - 1;
  if (range) {
    if (range[1]) start = Number(range[1]);
    if (range[2]) end = Math.min(Number(range[2]), size - 1);
    if (!range[1] && range[2]) { start = Math.max(0, size - Number(range[2])); end = size - 1; }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = String(end - start + 1);
  const stream = createReadStream(file.path, { start, end, highWaterMark: 256 * 1024 });
  return new Response(Readable.toWeb(stream) as ReadableStream, { status: range ? 206 : 200, headers });
});

// The Android app: what the newest version is, and the file itself.
app.get("/api/app/latest", async (c) => {
  const info = await latestApp();
  return info ? c.json(info) : c.json({ error: "The phone app isn't available yet" }, 404);
});
app.get("/api/app/apk", (c) => sendApk(c));
app.post("/api/app/link", async (c) => {
  if (!(await latestApp())) return c.json({ error: "The phone app isn't available yet" }, 404);
  const link = newDownloadLink();
  return c.json({ path: `/api/app/get/${link.token}`, lastsMs: link.expires - Date.now() });
});

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// The website: hashed assets are cached for good, and any other path gets the app's page so
// links like /album/dz:123 open directly.
app.use("/*", serveStatic({
  root: config.webDir,
  onFound: (path, c) => {
    c.header("Cache-Control", path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  },
}));
app.get("*", serveStatic({ path: `${config.webDir}/index.html`, onFound: (_path, c) => { c.header("Cache-Control", "no-cache"); } }));

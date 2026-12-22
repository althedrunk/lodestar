// The worker turns stars into playable files. For each album with starred songs that have
// no file yet, it picks the best untried release, hands it to InfiniDysk, waits for the
// import, matches files to songs, keeps the starred ones and removes the rest. A release
// that fails or doesn't hold the songs is noted, and the next one is tried.
import { letGoOfSongs } from "./copies.ts";
import { config } from "./config.ts";
import { ready } from "./connections.ts";
import { all, get, now, run, transaction, type AlbumRow, type GrabRow, type TrackRow } from "./db.ts";
import { request } from "./http.ts";
import * as dysk from "./infinidysk.ts";
import { log, message } from "./log.ts";
import { findReleases, type Candidate } from "./sources/prowlarr.ts";
import * as deezer from "./catalog/deezer.ts";
import { findLookalikes, holdLookalikes } from "./lookalikes.ts";
import { isAudio, matchFiles, readFileInfo } from "./tags.ts";
import { formatRank, sceneMp3 } from "./sources/matching.ts";
import { checkSafely, flacCheckOn, saveCheck, wantsBetter } from "./flaccheck.ts";
import { worthReplacing, type Check } from "./spectrum.ts";
import { levelSafely } from "./level.ts";

const SEARCH_TTL_MS = 12 * 3600 * 1000;       // reuse search results for retries within this time
const RETRY_AFTER_MS = 12 * 3600 * 1000;      // when every release failed, search again after this
const IMPORT_TIMEOUT_MS = 3 * 3600 * 1000;    // give up on an import that takes longer
const TICK_MS = 10_000;

// What the worker is doing for each album right now, for the song rows and the Activity panel.
export type StageName = "setup" | "waiting" | "paused" | "searching" | "found" | "importing" | "checking" | "retrying";
export interface Stage {
  stage: StageName; since: number;
  release?: string; indexer?: string | null; format?: string | null; hires?: boolean; size?: number | null;
  progress?: number | null; attempt?: number;
}
const stages = new Map<string, Stage>();
function setStage(albumId: string, stage: StageName, detail: Omit<Stage, "stage" | "since"> = {}) {
  const was = stages.get(albumId);
  stages.set(albumId, { ...(was?.stage === stage ? was : {}), ...detail, stage, since: was?.stage === stage ? was.since : now() });
}
export const albumStage = (albumId: string): Stage | null => stages.get(albumId) ?? null;

// A short running log of what happened, newest last. Kept in memory; recent results
// from the database fill it after a restart.
export interface ActivityEvent { at: number; albumId: string; kind: "info" | "ok" | "warn"; text: string }
const events: ActivityEvent[] = [];
export function note(albumId: string, kind: ActivityEvent["kind"], text: string) {
  // The same thing happening again (a search failing every few seconds) refreshes its line.
  const last = events.findLast((e) => e.albumId === albumId);
  if (last && last.text === text && now() - last.at < 3600_000) { last.at = now(); return; }
  events.push({ at: now(), albumId, kind, text });
  if (events.length > 200) events.splice(0, events.length - 200);
}
export function recentEvents(): ActivityEvent[] {
  if (events.length) return events;
  return all<GrabRow>("SELECT * FROM grabs WHERE status != 'importing' ORDER BY updated_at DESC LIMIT 30").reverse().map((g) => ({
    at: g.updated_at, albumId: g.album_id, kind: g.status === "done" ? "ok" as const : "warn" as const,
    text: g.status === "done" ? `Ready from "${g.release}"` : `"${g.release}" didn't work: ${g.error ?? "failed"}`,
  }));
}

const sizeText = (bytes: number | null | undefined) => !bytes ? "" : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
const formatText = (c: { format: string | null; hires?: boolean; bitrate?: number | null }) =>
  c.format === "flac" ? (c.hires ? "Hi-Res FLAC" : "FLAC") : c.format === "mp3" ? `MP3${c.bitrate ? ` ${c.bitrate}` : ""}` : c.format?.toUpperCase() ?? "unknown format";

// Which kind of copy to prefer, from Settings. Applies to music starred from now on.
export type QualityChoice = "lossless" | "hires" | "compact";
// What to do when no copy of the preferred kind exists: take the next best, or keep waiting.
export type FallbackChoice = "next-best" | "wait";
export function fallbackChoice(): FallbackChoice {
  return get<{ value: string }>("SELECT value FROM settings WHERE key = 'quality_fallback'")?.value === "wait" ? "wait" : "next-best";
}
// Whether a copy is the kind asked for: FLAC for lossless and hi-res, MP3/AAC for compact.
export const isPreferredKind = (c: { format: string | null }, choice: QualityChoice) =>
  choice === "compact" ? c.format === "mp3" || c.format === "m4a" : c.format === "flac";
const kindName = (choice: QualityChoice) => (choice === "compact" ? "MP3" : choice === "hires" ? "hi-res or lossless" : "lossless");

export function qualityChoice(): QualityChoice {
  const value = get<{ value: string }>("SELECT value FROM settings WHERE key = 'quality'")?.value;
  return value === "hires" || value === "compact" ? value : "lossless";
}

// Starred songs with no file, or whose file the FLAC check found was made from an MP3 or AAC,
// grouped by album. A song with a file waiting for you to check isn't searched for meanwhile;
// saying no to it makes it wanted again.
export function wantedAlbums(): string[] {
  return all<{ album_id: string }>(
    `SELECT DISTINCT t.album_id FROM stars s
       JOIN tracks t ON t.id = s.track_id
       LEFT JOIN files f ON f.track_id = s.track_id
     WHERE s.removed_at IS NULL AND (f.track_id IS NULL OR f.fc_upgrade = 1)
       AND NOT EXISTS (SELECT 1 FROM lookalikes l WHERE l.track_id = s.track_id)
     ORDER BY s.starred_at`,
  ).map((r) => r.album_id);
}

function wantedTracks(albumId: string): TrackRow[] {
  return all<TrackRow>(
    `SELECT t.* FROM tracks t JOIN stars s ON s.track_id = t.id LEFT JOIN files f ON f.track_id = t.id
     WHERE t.album_id = ? AND s.removed_at IS NULL AND (f.track_id IS NULL OR f.fc_upgrade = 1) ORDER BY t.disc, t.number`,
    albumId,
  );
}

// Songs of an album that play, but from a copy Lodestar is trying to better.
const upgrading = (albumId: string) => new Set(all<{ track_id: string }>(
  "SELECT f.track_id FROM files f JOIN tracks t ON t.id = f.track_id WHERE t.album_id = ? AND f.fc_upgrade = 1", albumId).map((r) => r.track_id));

const activeGrabs = () => all<GrabRow>("SELECT * FROM grabs WHERE status = 'importing'");

export function sanitize(name: string) {
  return name.replace(/[\\/\0]/g, " ").replace(/\s+/g, " ").slice(0, 180).trim() || "lodestar";
}

export async function candidatesFor(album: AlbumRow, fresh = false): Promise<Candidate[]> {
  const cached = get<{ candidates: string; searched_at: number }>(
    "SELECT candidates, searched_at FROM album_search WHERE album_id = ?", album.id,
  );
  const choice = qualityChoice();
  const ranked = (list: Candidate[]) => list.sort((x, y) => x.penalty - y.penalty || formatRank(x, choice) - formatRank(y, choice) || y.grabs - x.grabs);
  // Saved lists from before the scene-name rule may still call an MP3 release FLAC.
  const fixed = (list: Candidate[]) => list.map((c) => c.format === "flac" && sceneMp3(c.release) ? { ...c, format: "mp3" as const, hires: false } : c);
  if (!fresh && cached && now() - cached.searched_at < SEARCH_TTL_MS) return ranked(fixed(JSON.parse(cached.candidates)));
  log.info(`Searching Usenet for ${album.artist_name} - ${album.title}`);
  setStage(album.id, "searching");
  // While searches keep failing, the failure line is refreshed rather than repeated.
  const last = events.findLast((e) => e.albumId === album.id);
  if (!(last?.kind === "warn" && last.text.startsWith("Couldn't search"))) note(album.id, "info", "Searching");
  const found = ranked(await findReleases(album));
  run(
    `INSERT INTO album_search (album_id, candidates, searched_at, next_try_at, note) VALUES (?, ?, ?, NULL, NULL)
     ON CONFLICT(album_id) DO UPDATE SET candidates = excluded.candidates, searched_at = excluded.searched_at,
       next_try_at = NULL, note = NULL`,
    album.id, JSON.stringify(found), now(),
  );
  log.info(`  ${found.length} usable releases${found[0] ? `; best: ${found[0].release}` : ""}`);
  note(album.id, found.length ? "info" : "warn", found.length ? `${found.length} possible ${found.length === 1 ? "copy" : "copies"} found` : "No copies found");
  return found;
}

// Starts the next release for an album, or notes that none is left to try.
async function startGrab(albumId: string): Promise<void> {
  const album = get<AlbumRow>("SELECT * FROM albums WHERE id = ?", albumId);
  if (!album) return;
  const state = get<{ next_try_at: number | null }>("SELECT next_try_at FROM album_search WHERE album_id = ?", albumId);
  if (state?.next_try_at && state.next_try_at > now()) return;

  // A release is used up for this album once it failed (in the last week, unless you asked for
  // another go), or once it was matched after the newest star: it was checked for every starred
  // song by then.
  const newestStar = get<{ at: number }>(
    `SELECT MAX(s.starred_at) AS at FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE t.album_id = ? AND s.removed_at IS NULL`, albumId,
  )?.at ?? 0;
  const grabs = all<GrabRow>("SELECT * FROM grabs WHERE album_id = ? ORDER BY id DESC", albumId);
  const usedUpGrabs = grabs
    .filter((g) => (g.status === "failed" && !g.retry && now() - g.updated_at < 7 * 24 * 3600 * 1000) || (g.status === "done" && g.updated_at >= newestStar));
  const usedUp = new Set(usedUpGrabs.map((g) => g.guid));
  // The same release posted on another indexer holds the same files. (A failed download
  // may just be that indexer's copy, so only releases that came through count.)
  const usedUpNames = new Set(usedUpGrabs.filter((g) => g.status === "done").map((g) => g.release.toLowerCase()));
  const blocked = new Set(all<{ guid: string }>("SELECT guid FROM blocklist").map((r) => r.guid));
  const choice = qualityChoice();
  // Only songs wanting a better copy (the FLAC check flagged them): only real FLACs will do,
  // and never the copies they came from.
  const better = upgrading(albumId);
  const onlyBetter = better.size > 0 && wantedTracks(albumId).every((t) => better.has(t.id));
  const strict = fallbackChoice() === "wait" || onlyBetter;
  const flaggedGrabs = new Set(all<{ grab_id: number }>(
    `SELECT DISTINCT f.grab_id FROM files f JOIN tracks t ON t.id = f.track_id
     WHERE t.album_id = ? AND (f.fc_verdict IN ('lossy', 'lossy-high') OR f.fc_upgrade = 1)`, albumId).map((r) => r.grab_id));
  // A release that worked before for this album holds its other songs too: try it first.
  const worked = grabs.filter((g) => g.status === "done" && !blocked.has(g.guid) && !flaggedGrabs.has(g.id))
    .map((g) => ({ guid: g.guid, release: g.release, url: g.url, indexer: g.indexer, size: g.size ?? 0, format: g.format }));
  type Next = (typeof worked)[number] | Candidate;
  let next: Next | undefined;
  let candidates: Candidate[] | null = null;

  // A copy you chose yourself goes first, once, whatever the quality rules say.
  const pick = get<{ guid: string }>("SELECT guid FROM album_pick WHERE album_id = ?", albumId);
  let chosen = false;
  if (pick) {
    run("DELETE FROM album_pick WHERE album_id = ?", albumId);
    candidates = await candidatesFor(album);
    next = [...worked, ...candidates].find((c) => c.guid === pick.guid && !blocked.has(c.guid));
    chosen = Boolean(next);
  }
  next ??= worked.find((c) => !usedUp.has(c.guid));
  // The same release posted on another indexer holds the same files: skip it too.
  const flagged = grabs.filter((g) => flaggedGrabs.has(g.id));
  const flaggedGuids = new Set(flagged.map((g) => g.guid));
  const flaggedNames = new Set(flagged.map((g) => g.release.toLowerCase()));
  const untried = (c: Candidate) => !usedUp.has(c.guid) && !usedUpNames.has(c.release.toLowerCase()) && !blocked.has(c.guid) && !flaggedGuids.has(c.guid) && !flaggedNames.has(c.release.toLowerCase());
  const wantedKind: QualityChoice = onlyBetter ? "lossless" : choice;
  let fromSearch = false;
  if (!next) {
    candidates ??= await candidatesFor(album);
    next = candidates.find((c) => untried(c) && (onlyBetter ? isPreferredKind(c, "lossless") : !strict || isPreferredKind(c, choice)));
    // Copies you asked to try again that the search no longer lists.
    next ??= grabs.filter((g) => g.status === "failed" && g.retry && g.url)
      .map((g) => ({ guid: g.guid, release: g.release, url: g.url, indexer: g.indexer, size: g.size ?? 0, format: g.format }))
      .find((c) => !usedUp.has(c.guid) && !blocked.has(c.guid) && !flaggedGuids.has(c.guid) && (!strict || isPreferredKind(c, wantedKind)));
    fromSearch = Boolean(next);
  }
  candidates ??= [];

  // Not out on its own in the quality you want: the same recording may be on another album, a
  // soundtrack or compilation say. The songs are then picked out of that album as usual.
  let carrier: AlbumRow | null = null;
  if (!chosen && (!next || (fromSearch && !isPreferredKind(next, wantedKind)))) {
    const elsewhere = await onOtherAlbums(album, (c) => untried(c) && isPreferredKind(c, wantedKind));
    if (elsewhere) {
      next = elsewhere.candidate;
      carrier = elsewhere.album;
    }
  }

  if (!next && onlyBetter) {
    // Nothing better around: the songs keep the copy they have, and Lodestar stops looking.
    run(`UPDATE files SET fc_upgrade = 2 WHERE fc_upgrade = 1 AND track_id IN (SELECT id FROM tracks WHERE album_id = ?)`, albumId);
    log.info(`No better copy of ${album.artist_name} - ${album.title} found; keeping the one it has`);
    note(albumId, "info", "No better copy found; keeping the one you have");
    stages.delete(albumId);
    return;
  }

  if (!next) {
    const usable = candidates.filter((c) => !blocked.has(c.guid));
    const why = !usable.length ? "Nothing found yet"
      : strict && !usable.some((c) => isPreferredKind(c, choice)) ? `No ${kindName(choice)} copy found yet`
      : "Every copy found so far failed";
    run("UPDATE album_search SET next_try_at = ?, note = ? WHERE album_id = ?", now() + RETRY_AFTER_MS, why, albumId);
    if (!get("SELECT 1 FROM album_search WHERE album_id = ?", albumId))
      run("INSERT INTO album_search (album_id, candidates, searched_at, next_try_at, note) VALUES (?, '[]', ?, ?, ?)",
        albumId, now(), now() + RETRY_AFTER_MS, why);
    log.info(`Nothing left to try for ${album.artist_name} - ${album.title} (${why}); trying again later`);
    note(albumId, "warn", `${why}; trying again in 12 hours`);
    stages.delete(albumId);
    return;
  }

  if (carrier) {
    log.info(`${album.artist_name} - ${album.title}: using "${carrier.title}", which has the same recording`);
    note(albumId, "info", `Not out on its own as ${kindName(wantedKind)}, so taking it from "${carrier.title}", which has the same recording`);
  }
  const created = now();
  const grab = run(
    `INSERT INTO grabs (album_id, guid, release, url, indexer, size, format, status, created_at, updated_at, chosen)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'importing', ?, ?, ?)`,
    albumId, next.guid, next.release, next.url, next.indexer, next.size, next.format, created, created, chosen ? 1 : 0,
  );
  const grabId = Number(grab.lastInsertRowid);
  run("UPDATE grabs SET retry = 0 WHERE album_id = ? AND guid = ?", albumId, next.guid);
  const attempt = grabs.length + 1;
  setStage(albumId, "found", { release: next.release, indexer: next.indexer, format: next.format, hires: "hires" in next ? Boolean(next.hires) : false, size: next.size, attempt, progress: null });
  note(albumId, "info", `Found "${next.release}"${next.indexer ? ` on ${next.indexer}` : ""} · ${[formatText(next), sizeText(next.size)].filter(Boolean).join(" · ")}`);
  try {
    const nzb = await (await request(next.url, "Fetching the NZB", { timeout: 60_000 })).text();
    if (!/<nzb[\s>]/i.test(nzb)) throw new Error("Prowlarr did not return an NZB");
    const nzoId = await dysk.addNzb(nzb, sanitize(next.release));
    run("UPDATE grabs SET nzo_id = ?, updated_at = ? WHERE id = ?", nzoId, now(), grabId);
    log.info(`Queued "${next.release}" for ${album.artist_name} - ${album.title} (${nzoId})`);
    setStage(albumId, "importing");
    note(albumId, "info", "Importing");
  } catch (error) {
    fail(grabId, message(error));
  }
}

// Looks for an album's starred songs on other albums with the very same recordings (Deezer
// ISRCs), a few albums at most, and returns the first copy of one that will do.
async function onOtherAlbums(album: AlbumRow, ok: (c: Candidate) => boolean): Promise<{ album: AlbumRow; candidate: Candidate } | null> {
  const tried = new Set<string>([album.id]);
  for (const song of wantedTracks(album.id).slice(0, 3)) {
    const others = await deezer.sameRecordingElsewhere(song).catch((e) => {
      log.warn(`Looking for ${song.title} on other albums: ${message(e)}`);
      return [] as AlbumRow[];
    });
    for (const other of others) {
      if (tried.has(other.id) || tried.size > 3) continue;
      tried.add(other.id);
      const found = await findReleases(other).catch((e) => {
        log.warn(`Searching for ${other.title}: ${message(e)}`);
        return [] as Candidate[];
      });
      const pick = found.find(ok);
      if (pick) return { album: other, candidate: pick };
    }
  }
  return null;
}

function fail(grabId: number, error: string) {
  run("UPDATE grabs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", error.slice(0, 500), now(), grabId);
  log.warn(`Grab ${grabId} failed: ${error}`);
  const albumId = get<{ album_id: string }>("SELECT album_id FROM grabs WHERE id = ?", grabId)?.album_id;
  if (albumId) {
    note(albumId, "warn", `That copy didn't work: ${error}`);
    setStage(albumId, "retrying");
  }
}

// The songs themselves packed compressed can't be streamed, whatever is blocked: says so plainly.
function packedSongs(failMessage: string | null | undefined): string | null {
  const packed = dysk.compressedFile(failMessage);
  return packed && !packed.extra ? `${packed.name} is compressed inside its archive, and only uncompressed files can be streamed` : null;
}

// Follows one import in InfiniDysk to the end.
async function checkGrab(grab: GrabRow): Promise<void> {
  if (!grab.nzo_id) return fail(grab.id, "Never reached InfiniDysk");
  const queued = await dysk.queueSlot(grab.nzo_id);
  if (queued) {
    const pct = Number(queued.percentage);
    if (stages.get(grab.album_id)?.stage !== "found") setStage(grab.album_id, "importing", { release: grab.release, indexer: grab.indexer, format: grab.format, size: grab.size, progress: Number.isFinite(pct) ? pct : null });
    else setStage(grab.album_id, "importing", { progress: Number.isFinite(pct) ? pct : null });
    if (now() - grab.created_at > IMPORT_TIMEOUT_MS) {
      await dysk.removeFromQueue(grab.nzo_id).catch(() => {});
      fail(grab.id, "InfiniDysk took too long to import it");
    }
    return;
  }
  const slot = await dysk.historySlot(grab.nzo_id);
  if (!slot) return fail(grab.id, "The import left InfiniDysk");
  if (slot.status !== "Completed") {
    // A compressed rip log or cue sheet: InfiniDysk is told to leave those out and goes again.
    const again = await dysk.retryWithoutExtras(grab.nzo_id, slot.fail_message,
      (id) => run("UPDATE grabs SET nzo_id = ?, created_at = ?, updated_at = ? WHERE id = ?", id, now(), now(), grab.id))
      .catch((e) => { log.warn(`Couldn't retry "${grab.release}" without its extras: ${message(e)}`); return null; });
    if (again) {
      log.info(`"${grab.release}": ${again.file} was compressed; InfiniDysk now skips ${again.added.join(", ") || "it"}, importing again (${again.id})`);
      note(grab.album_id, "info", `${again.file} in it was compressed, so InfiniDysk now leaves out files like that. Trying it again`);
      setStage(grab.album_id, "importing", { progress: null });
      return;
    }
    await dysk.forgetHistory(grab.nzo_id).catch(() => {});
    return fail(grab.id, `InfiniDysk: ${packedSongs(slot.fail_message) ?? (slot.fail_message || slot.status || "failed")}`);
  }
  const dir = dysk.contentDir(slot);
  if (!dir) return fail(grab.id, "InfiniDysk reported no folder");
  run("UPDATE grabs SET dir = ?, updated_at = ? WHERE id = ?", dir, now(), grab.id);
  setStage(grab.album_id, "checking", { progress: 100 });
  note(grab.album_id, "info", "Checking the songs");
  // An NZB you uploaded for this album takes over the starred songs it holds once it's in.
  await keepStarred(grab, dir, grab.indexer === "Your upload");
}

// Matches the release's files to the album and keeps only the starred songs.
export async function keepStarred(grab: GrabRow, dir: string, takeOver = false): Promise<void> {
  const entries = await dysk.walk(dir);
  const audio = entries.filter((e) => isAudio(e.name));
  const allTracks = all<TrackRow>("SELECT * FROM tracks WHERE album_id = ?", grab.album_id);
  let files = [];
  for (const entry of audio) files.push(await readFileInfo(entry));
  // Set to wait for lossless: a release that turns out to be MP3 or AAC is turned away, even
  // though its name or size said FLAC. A copy you chose or uploaded is kept as it is.
  const choice = qualityChoice();
  let wrong: string | null = null;   // the format it really was, when turned away
  if (!grab.chosen && !takeOver && fallbackChoice() === "wait" && choice !== "compact") {
    const right = files.filter((f) => isPreferredKind(f, choice));
    if (right.length < files.length) wrong = files.find((f) => !isPreferredKind(f, choice))?.format ?? null;
    files = right;
  }
  const actual = files[0]?.format ?? wrong;
  if (audio.length && actual && actual !== grab.format) run("UPDATE grabs SET format = ? WHERE id = ?", actual, grab.id);
  // Match against the whole track list, so a song is never mistaken for a neighbour.
  const matched = matchFiles(files, allTracks);
  if (takeOver) {
    const held = all<{ track_id: string }>(
      `SELECT f.track_id FROM files f JOIN tracks t ON t.id = f.track_id JOIN stars s ON s.track_id = f.track_id
       WHERE t.album_id = ? AND s.removed_at IS NULL`, grab.album_id).map((r) => r.track_id).filter((id) => matched.has(id));
    if (held.length) await letGoOfSongs(grab.album_id, held);
  }
  const wanted = wantedTracks(grab.album_id);
  const better = upgrading(grab.album_id);
  const keep = new Map(wanted.filter((t) => matched.has(t.id)).map((t) => [t.id, matched.get(t.id)!]));

  // The FLAC check, on each song about to be kept. A song that's here to replace a flagged
  // copy only does so if it's better; otherwise the copy you have stays.
  const checks = new Map<string, Check>();
  if (flacCheckOn()) {
    for (const [trackId, file] of keep) {
      if (file.format !== "flac") continue;
      const track = wanted.find((t) => t.id === trackId);
      checks.set(trackId, await checkSafely(file.path, file.durationS ?? track?.duration_s ?? null));
    }
  }
  const swaps: string[] = [];
  let noBetter = 0;   // here, but no better than the copy you have
  for (const trackId of better) {
    if (!keep.has(trackId)) continue;
    const file = keep.get(trackId)!;
    if (!grab.chosen && (file.format !== "flac" || worthReplacing(checks.get(trackId)?.verdict))) { keep.delete(trackId); noBetter++; }
    else swaps.push(trackId);
  }

  // Starred songs still without a file may be here under another name: a file nobody claimed
  // that runs the same length is kept for you to check on the Import page.
  const maybe = findLookalikes(files, matched.values(), wanted.filter((t) => !keep.has(t.id) && !better.has(t.id)));

  if (keep.size === 0 && maybe.length === 0) {
    await dysk.removeFolder(grab.nzo_id, dir).catch((e) => log.warn(`Couldn't remove ${dir}: ${message(e)}`));
    const flaggedToo = wanted.some((t) => better.has(t.id) && matched.has(t.id));
    return fail(grab.id, flaggedToo ? "Its songs failed the FLAC check too"
      : wrong && !files.length ? `It was ${wrong === "m4a" ? "AAC" : wrong.toUpperCase()}, not ${kindName(choice)}`
      : `None of the ${audio.length} files is a starred song`);
  }
  // Even volume: every song gets its level before it can be played, like a streaming service
  // measuring at upload. Untagged songs are measured now (about a second each).
  for (const [trackId, file] of keep) {
    if (file.rgGain != null) continue;
    const level = await levelSafely(file.path, file.format);
    if (level) keep.set(trackId, { ...file, rgGain: level.gain, rgPeak: level.peak, rgSource: level.source });
  }

  // The better copies take over: the flagged files leave first.
  if (swaps.length) await letGoOfSongs(grab.album_id, swaps);

  transaction(() => {
    for (const [trackId, file] of keep) {
      run(
        `INSERT INTO files (track_id, path, dysk_path, grab_id, format, bitrate, sample_rate, bit_depth, size, added_at, checked_at,
           rg_gain, rg_peak, rg_source, rg_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(track_id) DO NOTHING`,
        trackId, file.path, file.entry.path, grab.id, file.format, file.bitrate, file.sampleRate, file.bitDepth,
        file.entry.size ?? null, now(), now(),
        // Its level for even volume (left empty only if the file couldn't be read; level.ts retries).
        file.rgGain, file.rgGain != null ? file.rgPeak : null, file.rgSource, file.rgGain != null ? now() : null,
      );
      const check = checks.get(trackId);
      if (check) saveCheck(trackId, check, wantsBetter(check.verdict, grab.id) ? 1 : 0);
    }
    holdLookalikes(grab.id, maybe);
    run("UPDATE grabs SET status = 'done', error = NULL, updated_at = ? WHERE id = ?", now(), grab.id);
  });

  // Everything else in the release leaves InfiniDysk.
  const kept = new Set([...keep.values(), ...maybe.map((m) => m.file)].map((f) => f.entry.path));
  let removed = 0;
  for (const entry of entries) {
    if (kept.has(entry.path) || !entry.item_id) continue;
    if (!isAudio(entry.name) && !/\.(cue|m3u8?|nzb|log|txt|nfo|sfv|accurip)$/i.test(entry.name)) continue;
    await dysk.removeItem(entry.item_id).then(() => removed++).catch((e) => log.warn(`Couldn't remove ${entry.path}: ${message(e)}`));
  }
  const missing = wanted.length - keep.size - maybe.length;
  const stillMissing = missing - noBetter;
  const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;
  const flagged = [...checks].filter(([id, c]) => keep.has(id) && worthReplacing(c.verdict)).length;
  const fresh = keep.size - swaps.length;
  const said = [
    fresh ? `Ready: ${songs(fresh)}${flagged ? ` (${flagged} failed the FLAC check, so Lodestar keeps looking)` : ""}` : "",
    swaps.length ? `${songs(swaps.length)} swapped for a better copy` : "",
    noBetter ? `${songs(noBetter)} no better than the copy you have` : "",
    maybe.length ? `${maybe.length} to check on the Import page` : "",
    stillMissing > 0 ? `${stillMissing} still to find` : "",
  ].filter(Boolean).join("; ");
  note(grab.album_id, "ok", said || "Ready");
  if (missing) setStage(grab.album_id, "retrying"); else stages.delete(grab.album_id);
  log.info(`"${grab.release}": kept ${keep.size} starred song(s), removed ${removed} other file(s)` +
    (maybe.length ? `, held ${maybe.length} look-alike(s) to check` : "") +
    (swaps.length ? `, swapped ${swaps.length} flagged song(s) for this copy` : "") +
    (noBetter ? `, ${noBetter} flagged song(s) were no better here` : "") +
    (stillMissing > 0 ? `; ${stillMissing} starred song(s) weren't in it, trying another release` : ""));
}

let running = false;

export async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const grab of ready().infinidysk ? activeGrabs() : []) {
      await checkGrab(grab).catch((e) => log.warn(`Checking grab ${grab.id}: ${message(e)}`));
    }
    // Albums with a copy on its way, including one being taken in from an import.
    const busy = new Set(all<{ album_id: string }>("SELECT album_id FROM grabs WHERE status IN ('importing', 'adopting')").map((g) => g.album_id));
    let slots = config.maxActiveGrabs - busy.size;
    const wanted = wantedAlbums();
    for (const id of stages.keys()) if (!wanted.includes(id)) stages.delete(id);
    // Nothing to search with or import into yet: wait for setup rather than fail every album.
    const connected = ready();
    if (!connected.infinidysk || !connected.prowlarr) {
      for (const albumId of wanted) if (!busy.has(albumId)) setStage(albumId, "setup");
      return;
    }
    for (const albumId of wanted) {
      if (busy.has(albumId)) continue;
      if (slots <= 0) { if (!stages.has(albumId)) setStage(albumId, "waiting"); continue; }
      const before = activeGrabs().length;
      await startGrab(albumId).catch((e) => {
        log.warn(`Starting ${albumId}: ${message(e)}`);
        note(albumId, "warn", `Couldn't search just now: ${message(e)}`);
        setStage(albumId, "paused");
      });
      if (activeGrabs().length > before) slots--;
    }
  } finally {
    running = false;
  }
}

export function startWorker() {
  const loop = async () => {
    await tick().catch((e) => log.error(`Worker: ${message(e)}`));
    setTimeout(loop, TICK_MS);
  };
  setTimeout(loop, 2_000);
}

// What the app shows for a starred song.
export function trackState(trackId: string): "ready" | "finding" | "not-found" | "removed" {
  const star = get<{ removed_at: number | null }>("SELECT removed_at FROM stars WHERE track_id = ?", trackId);
  if (get("SELECT 1 FROM files WHERE track_id = ?", trackId)) return star?.removed_at ? "removed" : "ready";
  if (star?.removed_at) return "removed";
  const albumId = get<{ album_id: string }>("SELECT album_id FROM tracks WHERE id = ?", trackId)?.album_id;
  const search = albumId ? get<{ next_try_at: number | null }>("SELECT next_try_at FROM album_search WHERE album_id = ?", albumId) : undefined;
  return search?.next_try_at && search.next_try_at > now() ? "not-found" : "finding";
}

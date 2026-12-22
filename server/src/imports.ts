// NZBs you bring yourself.
//
// - Uploaded for an album (from its Copies sheet): it becomes that album's copy at once,
//   like choosing one from the list.
// - Uploaded without an album, or added straight to Lodestar's category in InfiniDysk:
//   Lodestar reads the files' tags, works out which album it is, and adds the songs. When
//   it isn't sure, the import waits in the Activity panel for you to say which album.
//
// Adding an import fills songs you don't have yet; saying "use it for this album" yourself
// replaces the copy you had.
import { createHash } from "node:crypto";
import * as deezer from "./catalog/deezer.ts";
import { CopyError, letGoOfSongs, starredCount } from "./copies.ts";
import { all, get, now, run, transaction, type GrabRow, type TrackRow } from "./db.ts";
import { ready } from "./connections.ts";
import * as dysk from "./infinidysk.ts";
import { HttpError } from "./http.ts";
import { log, message } from "./log.ts";
import { explain } from "./reasons.ts";
import { norm } from "./sources/matching.ts";
import { findLookalikes, lookalikeCount, lookalikesForGrab, rememberNo, settledLookalikes, type LookalikeRow } from "./lookalikes.ts";
import { isAudio, matchFiles, readFileInfo, type AudioFile } from "./tags.ts";
import { existsSync } from "node:fs";
import { keepStarred, note, sanitize, tick } from "./worker.ts";
import { levelSafely } from "./level.ts";

const MAX_NZB_BYTES = 25 * 1024 * 1024;
const SCAN_EVERY_MS = 60_000;

export interface ImportRow {
  nzo_id: string; name: string; dir: string | null; status: string; album_id: string | null;
  suggestions: string | null; songs: string | null; note: string | null; created_at: number; updated_at: number;
}
// One song an import holds, for choosing which to keep.
export interface ImportSong { id: string; disc: number; number: number; title: string; starred: boolean; have: boolean }
export interface Suggestion { albumId: string; title: string; artist: string; cover: string | null; year: number | null; matched: number; files: number; tracks: number; starred?: number }

// Checks an uploaded NZB and finds a name for it.
export function readNzb(text: string, fileName: string | null): { nzb: string; name: string } {
  if (Buffer.byteLength(text) > MAX_NZB_BYTES) throw new CopyError("That NZB is too big (over 25 MB)");
  if (!/<nzb[\s>]/i.test(text) || !/<file[\s>]/i.test(text)) throw new CopyError("That doesn't look like an NZB file");
  const meta = text.match(/<meta\s+type=["']name["']\s*>([^<]{1,300})<\/meta>/i)?.[1]?.trim();
  const fromFile = fileName?.replace(/\.nzb$/i, "").trim();
  return { nzb: text, name: sanitize(meta || fromFile || "Uploaded NZB") };
}

// InfiniDysk being unreachable reads as a plain sentence, not a network error.
async function viaInfiniDysk<T>(work: Promise<T>): Promise<T> {
  try { return await work; }
  catch (error) {
    if (error instanceof CopyError) throw error;
    log.warn(`InfiniDysk: ${message(error)}`);
    throw new CopyError("Couldn't reach InfiniDysk just now. Try again in a moment.", 502);
  }
}

const kick = () => void tick().catch((e) => log.warn(`Worker: ${message(e)}`));

// An NZB for one album. Once it's in, the starred songs it holds take over from the copy you
// have now; songs it doesn't hold keep the files they have.
export async function uploadForAlbum(albumId: string, text: string, fileName: string | null) {
  if (!get("SELECT 1 FROM albums WHERE id = ?", albumId) || !starredCount(albumId))
    throw new CopyError("Star the songs you want from this album first", 409);
  const { nzb, name } = readNzb(text, fileName);
  const guid = `upload:${createHash("sha256").update(nzb).digest("hex").slice(0, 24)}`;
  const nzoId = await viaInfiniDysk(dysk.addNzb(nzb, name));
  // Recorded straight away (no await in between), so the worker follows this import and
  // doesn't mistake it for a stranger in the category.
  const at = now();
  run(`INSERT INTO grabs (album_id, guid, release, url, indexer, size, format, nzo_id, status, created_at, updated_at, chosen)
       VALUES (?, ?, ?, '', 'Your upload', NULL, NULL, ?, 'importing', ?, ?, 1)`, albumId, guid, name, nzoId, at, at);
  run("DELETE FROM album_pick WHERE album_id = ?", albumId);
  run("UPDATE album_search SET next_try_at = NULL, note = NULL WHERE album_id = ?", albumId);
  note(albumId, "info", `You uploaded "${name}"`);
  kick();
}

// An NZB without an album: Lodestar works out which one it is once it has imported.
export async function uploadLoose(text: string, fileName: string | null) {
  const { nzb, name } = readNzb(text, fileName);
  const nzoId = await viaInfiniDysk(dysk.addNzb(nzb, name));
  run(`INSERT INTO imports (nzo_id, name, status, created_at, updated_at) VALUES (?, ?, 'importing', ?, ?)
       ON CONFLICT(nzo_id) DO NOTHING`, nzoId, name, now(), now());
  void scanImports();
  return nzoId;
}

// ---------- Finding strangers in the category ----------

let scanning = false;
let lastScan = 0;
let soon: ReturnType<typeof setTimeout> | null = null;
const SOON_MS = 5_000;

export async function scanImports(): Promise<void> {
  if (scanning || !ready().infinidysk) return;
  scanning = true;
  lastScan = now();
  try {
    const { queue, history } = await dysk.categoryJobs();
    const known = new Set(all<{ nzo_id: string }>("SELECT nzo_id FROM grabs WHERE nzo_id IS NOT NULL").map((r) => r.nzo_id));
    const imports = new Map(all<ImportRow>("SELECT * FROM imports").map((r) => [r.nzo_id, r]));
    for (const slot of [...queue, ...history]) {
      if (known.has(slot.nzo_id) || imports.has(slot.nzo_id) || dysk.wasReplaced(slot.nzo_id)) continue;
      const name = slot.name || slot.filename || slot.nzo_id;
      run("INSERT INTO imports (nzo_id, name, status, created_at, updated_at) VALUES (?, ?, 'importing', ?, ?)", slot.nzo_id, name, now(), now());
      imports.set(slot.nzo_id, get<ImportRow>("SELECT * FROM imports WHERE nzo_id = ?", slot.nzo_id)!);
      log.info(`Found "${name}" in InfiniDysk's ${"lodestar"} category`);
    }
    // Imports that have finished in InfiniDysk move on to being matched.
    for (const row of imports.values()) {
      if (row.status !== "importing") continue;
      const done = history.find((s) => s.nzo_id === row.nzo_id);
      if (!done) {
        if (!queue.some((s) => s.nzo_id === row.nzo_id) && now() - row.created_at > 10 * 60_000)
          setStatus(row.nzo_id, "failed", { note: "It left InfiniDysk before finishing" });
        continue;
      }
      if (done.status !== "Completed") {
        // A compressed rip log or cue sheet: InfiniDysk is told to leave those out and goes again.
        const again = await dysk.retryWithoutExtras(row.nzo_id, done.fail_message,
          (id) => run("UPDATE imports SET nzo_id = ?, created_at = ?, updated_at = ? WHERE nzo_id = ?", id, now(), now(), row.nzo_id))
          .catch((e) => { log.warn(`Couldn't retry "${row.name}" without its extras: ${message(e)}`); return null; });
        if (again) {
          log.info(`"${row.name}": ${again.file} was compressed; InfiniDysk now skips ${again.added.join(", ") || "it"}, importing again (${again.id})`);
          continue;
        }
        setStatus(row.nzo_id, "failed", { note: done.fail_message || done.status || "InfiniDysk couldn't import it" });
        continue;
      }
      const dir = dysk.contentDir(done);
      if (!dir) { setStatus(row.nzo_id, "failed", { note: "InfiniDysk reported no folder" }); continue; }
      setStatus(row.nzo_id, "checking", { dir });
    }
    for (const row of all<ImportRow>("SELECT * FROM imports WHERE status = 'checking'")) {
      await checkImport(row).catch((e) => {
        log.warn(`Checking import ${row.name}: ${message(e)}`);
        setStatus(row.nzo_id, "failed", { note: message(e) });
      });
    }
    await tidyLookalikes();
  } catch (error) {
    log.warn(`Scanning InfiniDysk for imports: ${message(error)}`);
  } finally {
    scanning = false;
    // While something is still importing, look again soon rather than in a minute.
    if (!soon && get("SELECT 1 FROM imports WHERE status IN ('importing', 'checking')")) {
      soon = setTimeout(() => { soon = null; void scanImports(); }, SOON_MS);
    }
  }
}

export function startImportScanner() {
  setInterval(() => { if (now() - lastScan >= SCAN_EVERY_MS - 1000) void scanImports(); }, SCAN_EVERY_MS);
  setTimeout(() => void scanImports(), 15_000);
}

function setStatus(nzoId: string, status: string, extra: { dir?: string; note?: string | null; albumId?: string | null; suggestions?: Suggestion[]; songs?: ImportSong[] } = {}) {
  run(`UPDATE imports SET status = ?, dir = COALESCE(?, dir), note = ?, album_id = COALESCE(?, album_id),
         suggestions = COALESCE(?, suggestions), songs = ?, updated_at = ? WHERE nzo_id = ?`,
    status, extra.dir ?? null, extra.note ?? null, extra.albumId ?? null,
    extra.suggestions ? JSON.stringify(extra.suggestions) : null, extra.songs ? JSON.stringify(extra.songs) : null, now(), nzoId);
}

async function audioIn(dir: string): Promise<AudioFile[]> {
  const entries = (await dysk.walk(dir)).filter((e) => isAudio(e.name));
  const files: AudioFile[] = [];
  for (const entry of entries) files.push(await readFileInfo(entry));
  return files;
}

const mostCommon = (values: Array<string | null>) => {
  const counts = new Map<string, number>();
  for (const v of values) if (v?.trim()) counts.set(v.trim(), (counts.get(v.trim()) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

// "Fontaines.D.C.-Skinty.Fia-CD-FLAC-2022-MOD" → "Fontaines D C Skinty Fia"
function nameToQuery(name: string) {
  return name.replace(/[._]+/g, " ")
    .replace(/\b(19|20)\d{2}\b.*$/, "")
    .replace(/\b(flac|mp3|web|cd|vinyl|lp|16bit|24bit|lossless|320|v0|aac|deluxe edition|remaster(ed)?)\b/gi, " ")
    .replace(/[-–]+/g, " ").replace(/\s+/g, " ").trim();
}

// How well an album's track list fits the files.
async function fit(albumId: string, files: AudioFile[]): Promise<Suggestion | null> {
  const album = await deezer.loadAlbum(albumId).catch(() => null);
  if (!album) return null;
  const tracks = deezer.albumTracks(album.id);
  const pairs = matchFiles(files, tracks);
  // How many of those songs you've starred on this edition: the edition you meant.
  const stars = new Set(all<{ track_id: string }>(
    "SELECT s.track_id FROM stars s JOIN tracks t ON t.id = s.track_id WHERE t.album_id = ? AND s.removed_at IS NULL", album.id).map((r) => r.track_id));
  const starred = [...pairs.keys()].filter((id) => stars.has(id)).length;
  return { albumId: album.id, title: album.title, artist: album.artist_name, cover: album.cover, year: album.year, matched: pairs.size, files: files.length, tracks: tracks.length, starred };
}

// The albums of starred songs that have no file yet and that these files are. The same song
// often comes out as a single and again on the album, as one recording; a file of it should
// fill the star you already have rather than start a second copy from the other release.
function waitingFor(files: AudioFile[]): string[] {
  const squash = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const artists = [...new Set(files.map((f) => squash(f.artist)).filter(Boolean))];
  if (!artists.length) return [];
  const same = (name: string) => {
    const n = squash(name);
    return !!n && artists.some((a) => a === n || (a.length > 3 && n.length > 3 && (a.includes(n) || n.includes(a))));
  };
  const waiting = all<TrackRow & { album_artist: string }>(
    `SELECT t.*, a.artist_name AS album_artist FROM stars s
       JOIN tracks t ON t.id = s.track_id JOIN albums a ON a.id = t.album_id
      WHERE s.removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM files f WHERE f.track_id = t.id)`)
    .filter((t) => same(t.album_artist) || same(t.artist_name));
  const albumOf = new Map(waiting.map((t) => [t.id, t.album_id]));
  return [...new Set([...matchFiles(files, waiting).keys()].map((id) => albumOf.get(id)!))];
}

// Works out which album a folder of music is: from your waiting stars, then its tags, then
// the release name.
export async function guessAlbum(dir: string, name: string) {
  const files = await audioIn(dir);
  if (!files.length) return { files, fits: [] as Suggestion[], sure: null };
  const artist = mostCommon(files.map((f) => f.artist));
  const albumTag = mostCommon(files.map((f) => f.album));
  // "Artist - Album - 03 - Song" (one song from an album): the first two parts name the album.
  const parts = name.split(/\s+-\s+/);
  const albumPart = parts.length >= 3 ? nameToQuery(parts.slice(0, 2).join(" ")) : null;
  const queries = [...new Set([artist && albumTag ? `${artist} ${albumTag}` : null, albumPart, nameToQuery(name)].filter(Boolean) as string[])];
  const seen = new Set<string>();
  const fits: Suggestion[] = [];
  for (const id of waitingFor(files)) {
    seen.add(id);
    const f = await fit(id, files);
    if (f) fits.push(f);
  }
  let searched = 0;
  for (const q of queries) {
    const found = await deezer.search(q, 5).catch(() => null);
    for (const a of found?.albums ?? []) {
      if (seen.has(a.id) || searched >= 6) continue;
      seen.add(a.id);
      searched++;
      const f = await fit(a.id, files);
      if (f) fits.push(f);
    }
  }
  // Albums that hold most of the files first; among those, the edition holding your stars;
  // then most files matched; between equals, the edition whose song count is closest to the
  // number of files (a deluxe edition has songs the folder doesn't).
  const enough = Math.max(1, Math.ceil(files.length * 0.8));
  const covers = (f: Suggestion) => (f.matched >= enough ? 1 : 0);
  const gap = (f: Suggestion) => Math.abs(f.tracks - f.files);
  const starred = (f: Suggestion) => f.starred ?? 0;
  fits.sort((a, b) => covers(b) - covers(a) || starred(b) - starred(a) || b.matched - a.matched || gap(a) - gap(b));
  const [best] = fits;
  // Sure enough to go ahead: most files match, and no other album fits just as well.
  // Albums listed twice in the catalogue (same title, artist and songs) aren't a real choice.
  const twin = (a: Suggestion, b: Suggestion) => norm(a.title) === norm(b.title) && norm(a.artist) === norm(b.artist) && a.tracks === b.tracks;
  const ties = fits.slice(1).filter((f) => starred(f) === starred(best) && f.matched === best.matched && gap(f) === gap(best));
  const tie = ties.some((f) => !twin(f, best));
  const sure = best && covers(best) && !tie ? best : null;
  return { files, fits, sure };
}

async function checkImport(row: ImportRow): Promise<void> {
  if (!row.dir) return setStatus(row.nzo_id, "failed", { note: "No folder" });
  const { files, fits, sure } = await guessAlbum(row.dir, row.name);
  if (!files.length) return setStatus(row.nzo_id, "failed", { note: "There's no music in it" });
  if (sure) return adopt(row.nzo_id, sure.albumId, { chosen: false, files });
  setStatus(row.nzo_id, "needs-you", {
    suggestions: fits.filter((f) => f.matched > 0).slice(0, 4),
    note: fits.some((f) => f.matched > 0) ? "Not sure which album this is" : "Couldn't tell which album this is",
  });
}

// How good a copy is, to compare two: hi-res lossless, then CD-quality lossless, then lossy by
// bitrate. A FLAC the check says was made from an MP3 or AAC counts as a good MP3, no more.
const LOSSLESS = new Set(["flac", "wav", "aif", "aiff", "alac"]);
function copyScore(q: { format: string | null; bitrate: number | null; sampleRate: number | null; bitDepth: number | null; verdict?: string | null }) {
  const format = (q.format ?? "").toLowerCase();
  const lossless = LOSSLESS.has(format) || (format === "m4a" && (q.bitrate ?? 0) > 500);
  if (lossless && (q.verdict === "lossy" || q.verdict === "lossy-high")) return 320;
  if (lossless) return (q.bitDepth ?? 16) > 16 || (q.sampleRate ?? 44100) > 48000 ? 3000 : 2000;
  const kbps = q.bitrate ?? 128;
  return kbps > 2000 ? kbps / 1000 : kbps;
}
// Clearly better: lossless over lossy, hi-res over CD quality, or a lossy file a good step up.
const clearlyBetter = (next: number, had: number) => next > had && (next >= 2000 || next - had >= 32);

// The songs an import holds a clearly better copy of than the one you have.
function betterHere(matched: Map<string, AudioFile>, ids: string[]): string[] {
  return ids.filter((id) => {
    const had = get<{ format: string | null; bitrate: number | null; sample_rate: number | null; bit_depth: number | null; fc_verdict: string | null }>(
      "SELECT format, bitrate, sample_rate, bit_depth, fc_verdict FROM files WHERE track_id = ?", id);
    const next = matched.get(id);
    if (!had || !next) return false;
    return clearlyBetter(copyScore(next), copyScore({ format: had.format, bitrate: had.bitrate, sampleRate: had.sample_rate, bitDepth: had.bit_depth, verdict: had.fc_verdict }));
  });
}

// Takes an import in as an album's songs. Which songs: the ones you chose (`tracks`); otherwise,
// if it holds some songs you've starred and some you haven't, it waits for you to choose; if
// every song in it is starred, or none are, it's all of them. It only fills songs that have no
// file yet, so imports add up and never undo each other, except where it's clearly better quality
// than the copy you have (FLAC over MP3, hi-res over CD): then it takes over those songs. When it
// holds nothing new or better: if you chose it yourself (`chosen`), its copies of those songs take
// over from the ones you had; if it was matched on its own, it waits for you.
export async function adopt(nzoId: string, albumId: string, options: { chosen: boolean; files?: AudioFile[]; tracks?: string[] }) {
  const row = get<ImportRow>("SELECT * FROM imports WHERE nzo_id = ?", nzoId);
  if (!row) throw new CopyError("That import isn't here any more", 404);
  if (!row.dir) throw new CopyError("That import hasn't finished in InfiniDysk yet", 409);
  if (row.status === "adopted" || row.status === "removed") throw new CopyError("That import has already been dealt with", 409);
  const album = await deezer.loadAlbum(albumId);
  const files = options.files ?? await viaInfiniDysk(audioIn(row.dir));
  const tracks = deezer.albumTracks(album.id);
  const matched = matchFiles(files, tracks);
  const missing = all<TrackRow>(
    `SELECT t.* FROM tracks t JOIN stars s ON s.track_id = t.id LEFT JOIN files f ON f.track_id = t.id
     WHERE t.album_id = ? AND s.removed_at IS NULL AND f.track_id IS NULL`, album.id);
  // No file matches by name, but one runs the same length as a starred song you're waiting for:
  // it's taken in to be checked rather than turned away.
  const onlyLookalikes = !matched.size && findLookalikes(files, [], missing).length > 0;
  if (!matched.size && !onlyLookalikes) throw new CopyError(`None of its files match ${album.title}`, 409);

  const starred = new Set(all<{ track_id: string }>(
    "SELECT s.track_id FROM stars s JOIN tracks t ON t.id = s.track_id WHERE t.album_id = ? AND s.removed_at IS NULL", album.id).map((r) => r.track_id));
  const have = new Set(all<{ track_id: string }>(
    "SELECT f.track_id FROM files f JOIN tracks t ON t.id = f.track_id WHERE t.album_id = ?", album.id).map((r) => r.track_id));
  const holds = [...matched.keys()];
  const starredHere = holds.filter((id) => starred.has(id));
  let wanted: string[];
  if (options.tracks) {
    wanted = options.tracks.filter((id) => matched.has(id));
    if (!wanted.length) throw new CopyError("Choose at least one of its songs", 400);
  } else if (starredHere.length && starredHere.length < holds.length) {
    // Some starred, some not: you say which to keep. Your stars come ticked.
    const songs: ImportSong[] = tracks.filter((t) => matched.has(t.id)).map((t) => ({
      id: t.id, disc: t.disc, number: t.number, title: t.title, starred: starred.has(t.id), have: have.has(t.id),
    }));
    setStatus(nzoId, "needs-you", { albumId: album.id, note: `Which songs do you want from ${album.title}?`, songs });
    return;
  } else wanted = starredHere.length ? starredHere : holds;
  const fills = wanted.filter((id) => !have.has(id));
  const upgrades = betterHere(matched, wanted.filter((id) => have.has(id)));

  if (!fills.length && !upgrades.length && !options.chosen && !onlyLookalikes) {
    setStatus(nzoId, "needs-you", { albumId: album.id, note: `You already have its songs from ${album.title}. Use it instead, or remove it.`,
      suggestions: [{ albumId: album.id, title: album.title, artist: album.artist_name, cover: album.cover, year: album.year, matched: matched.size, files: files.length, tracks: tracks.length }] });
    return;
  }

  const at = now();
  const grabId = Number(run(
    `INSERT INTO grabs (album_id, guid, release, url, indexer, size, format, nzo_id, dir, status, created_at, updated_at, chosen)
     VALUES (?, ?, ?, '', 'Added in InfiniDysk', NULL, ?, ?, ?, 'adopting', ?, ?, 1)`,
    album.id, `infinidysk:${nzoId}`, row.name, files[0]?.format ?? null, nzoId, row.dir, at, at,
  ).lastInsertRowid);
  // Nothing new in it and you chose it: it takes over those songs from the copy you had.
  // Otherwise only the songs it has a clearly better copy of change over.
  const swapped = !fills.length && options.chosen && wanted.length ? await letGoOfSongs(album.id, wanted)
    : upgrades.length ? await letGoOfSongs(album.id, upgrades) : 0;
  transaction(() => {
    for (const trackId of wanted) {
      if (starred.has(trackId)) continue;
      run(`INSERT INTO stars (track_id, starred_at, removed_at) VALUES (?, ?, NULL)
           ON CONFLICT(track_id) DO UPDATE SET removed_at = NULL`, trackId, at);
    }
  });
  const grab = get<GrabRow>("SELECT * FROM grabs WHERE id = ?", grabId)!;
  await keepStarred(grab, row.dir);
  const result = get<GrabRow>("SELECT * FROM grabs WHERE id = ?", grabId)!;
  if (result.status !== "done") {
    setStatus(nzoId, "failed", { note: result.error ?? "Its songs couldn't be matched" });
    return;
  }
  const kept = get<{ n: number }>("SELECT COUNT(*) AS n FROM files WHERE grab_id = ?", grabId)?.n ?? 0;
  const held = lookalikesForGrab(grabId);
  const songs = `${kept} ${kept === 1 ? "song" : "songs"}`;
  const check = held ? ` · ${held} ${held === 1 ? "file" : "files"} to check` : "";
  const said = kept === 0 && held ? `${held === 1 ? "A file" : `${held} files`} to check for ${album.title}`
    : fills.length && upgrades.length ? `Added ${songs} to ${album.title}, ${upgrades.length} of them in better quality than before${check}`
    : upgrades.length ? `Now playing ${songs} on ${album.title} from this better copy${check}`
    : swapped ? `Now playing ${songs} on ${album.title} from this copy${check}`
    : `Added ${songs} to ${album.title}${check}`;
  setStatus(nzoId, "adopted", { albumId: album.id, note: said });
  note(album.id, "ok", `Added from InfiniDysk: "${row.name}"`);
  kick();
}

// ---------- Files held back as possibly a song you're waiting for ----------

function lookalikeOrThrow(id: number) {
  const row = get<LookalikeRow>("SELECT * FROM lookalikes WHERE id = ?", id);
  if (!row) throw new CopyError("That file has already been dealt with", 404);
  return row;
}

async function letLookalikeGo(row: LookalikeRow) {
  run("DELETE FROM lookalikes WHERE id = ?", row.id);
  // Its folder may still hold songs in use, so only this file goes.
  if (row.item_id && !get("SELECT 1 FROM files WHERE dysk_path = ?", row.dysk_path))
    await dysk.removeItem(row.item_id).catch((e) => log.warn(`Couldn't remove ${row.dysk_path}: ${message(e)}`));
}

// "Yes, that's it": the file becomes the song's.
export async function confirmLookalike(id: number) {
  const row = lookalikeOrThrow(id);
  const track = get<TrackRow>("SELECT * FROM tracks WHERE id = ?", row.track_id);
  if (!track) { await letLookalikeGo(row); throw new CopyError("That song isn't in your library any more", 404); }
  if (get("SELECT 1 FROM files WHERE track_id = ?", row.track_id)) {
    await letLookalikeGo(row);
    return { title: track.title, already: true };
  }
  if (!existsSync(row.path)) {
    run("DELETE FROM lookalikes WHERE id = ?", row.id);
    throw new CopyError("That file isn't in InfiniDysk any more. Import it again to link it.", 404);
  }
  // Its level for even volume, before it becomes playable.
  const level = await levelSafely(row.path, row.format);
  transaction(() => {
    run(`INSERT INTO files (track_id, path, dysk_path, grab_id, format, bitrate, sample_rate, bit_depth, size, added_at, checked_at,
           rg_gain, rg_peak, rg_source, rg_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(track_id) DO NOTHING`,
      row.track_id, row.path, row.dysk_path, row.grab_id, row.format, row.bitrate, row.sample_rate, row.bit_depth, row.size, now(), now(),
      level?.gain ?? null, level?.peak ?? null, level?.source ?? null, level ? now() : null);
    run(`INSERT INTO stars (track_id, starred_at, removed_at) VALUES (?, ?, NULL)
         ON CONFLICT(track_id) DO UPDATE SET removed_at = NULL`, row.track_id, now());
    run("DELETE FROM lookalikes WHERE id = ?", row.id);
  });
  note(track.album_id, "ok", `Linked "${row.title}" to ${track.title}`);
  log.info(`Linked look-alike "${row.dysk_path}" to ${track.title} (${track.id})`);
  return { title: track.title, already: false };
}

// "No": the file goes and is never offered for this song again, and the song is looked for again.
export async function rejectLookalike(id: number) {
  const row = lookalikeOrThrow(id);
  rememberNo(row);
  await letLookalikeGo(row);
  const albumId = get<{ album_id: string }>("SELECT album_id FROM tracks WHERE id = ?", row.track_id)?.album_id;
  if (albumId) run("UPDATE album_search SET next_try_at = NULL, note = NULL WHERE album_id = ?", albumId);
  kick();
}

// Questions that answered themselves: the song found its file another way, or was unstarred.
async function tidyLookalikes() {
  for (const row of settledLookalikes()) await letLookalikeGo(row);
}

export function ignoreImport(nzoId: string) {
  if (!get("SELECT 1 FROM imports WHERE nzo_id = ?", nzoId)) throw new CopyError("That import isn't here any more", 404);
  setStatus(nzoId, "ignored");
}

export async function removeImport(nzoId: string) {
  const row = get<ImportRow>("SELECT * FROM imports WHERE nzo_id = ?", nzoId);
  if (!row) throw new CopyError("That import isn't here any more", 404);
  if (row.status === "adopted") throw new CopyError("Those songs are in your stars now; unstar them instead", 409);
  if (row.dir) await viaInfiniDysk(dysk.removeFolder(nzoId, row.dir));
  else await viaInfiniDysk(dysk.removeFromQueue(nzoId).catch(() => dysk.forgetHistory(nzoId)));
  setStatus(nzoId, "removed");
}

// "Try again" for an import that failed. If its files are in InfiniDysk they're looked at again;
// otherwise InfiniDysk runs the job again from the NZB it kept. Returns the import's id, which
// changes when it's a new job.
export async function retryImport(nzoId: string): Promise<string> {
  const row = get<ImportRow>("SELECT * FROM imports WHERE nzo_id = ?", nzoId);
  if (!row) throw new CopyError("That import isn't here any more", 404);
  if (row.status !== "failed") throw new CopyError("That import is already on its way", 409);
  if (row.dir) {
    const dir = row.dir;
    const inside = await viaInfiniDysk(dysk.walk(dir).catch((e) => {
      if (e instanceof HttpError && e.status === 404) return [];
      throw e;
    }));
    if (inside.some((e) => isAudio(e.name))) {
      setStatus(nzoId, "checking");
      void scanImports();
      return nzoId;
    }
  }
  const slot = await viaInfiniDysk(dysk.historySlot(nzoId));
  let id = nzoId;
  if (slot && slot.status !== "Completed") {
    id = await viaInfiniDysk(dysk.retryAsked(nzoId, slot.fail_message, (next) => transaction(() => {
      // A scan running at this moment may have taken the new job for a stranger.
      run("DELETE FROM imports WHERE nzo_id = ?", next);
      run("UPDATE imports SET nzo_id = ?, dir = NULL, status = 'importing', note = NULL, created_at = ?, updated_at = ? WHERE nzo_id = ?", next, now(), now(), nzoId);
    })));
  } else if (slot || await viaInfiniDysk(dysk.queueSlot(nzoId))) {
    run("UPDATE imports SET status = 'importing', note = NULL, created_at = ?, updated_at = ? WHERE nzo_id = ?", now(), now(), nzoId);
  } else throw new CopyError("InfiniDysk doesn't have this one any more. Drop the NZB on the Import page again.", 409);
  log.info(`Trying "${row.name}" again, as you asked`);
  void scanImports();
  return id;
}

// Imports as the browser sees them, newest first.
function importViews(where: string, ...values: Array<string | number>) {
  return all<ImportRow & { album_title: string | null; album_artist: string | null; album_cover: string | null }>(
    `SELECT i.*, a.title AS album_title, a.artist_name AS album_artist, a.cover AS album_cover
     FROM imports i LEFT JOIN albums a ON a.id = i.album_id
     WHERE ${where} ORDER BY i.updated_at DESC LIMIT 60`, ...values,
  ).map((r) => ({
    id: r.nzo_id, name: r.name, status: r.status, note: r.note, at: r.updated_at,
    album: r.album_id ? { id: r.album_id, title: r.album_title ?? "", artist: r.album_artist ?? "", cover: r.album_cover } : null,
    suggestions: r.suggestions ? JSON.parse(r.suggestions) as Suggestion[] : [],
    songs: r.status === "needs-you" && r.songs ? JSON.parse(r.songs) as ImportSong[] : null,
    reason: r.status === "failed" ? explain(r.note) : null,
  }));
}

// For the Import page: everything from the last 30 days.
export const listImports = () =>
  importViews("i.status IN ('importing', 'checking', 'needs-you') OR i.updated_at > ?", now() - 30 * 24 * 3600 * 1000);
// For its Health tab: the ones that failed, on their way, and just added.
export const failedImports = () => importViews("i.status = 'failed'");
export const workingImports = () => importViews("i.status IN ('importing', 'checking')");
export const recentlyAdded = () => importViews("i.status = 'adopted' AND i.updated_at > ?", now() - 3600_000).map((i) => ({ id: i.id, note: i.note }));

// How many imports are waiting for you to say which album they are.
export const importsNeedingYou = () => (get<{ n: number }>("SELECT COUNT(*) AS n FROM imports WHERE status = 'needs-you'")?.n ?? 0) + lookalikeCount();

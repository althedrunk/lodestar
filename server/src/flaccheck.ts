// The FLAC check, as Lodestar uses it: new copies are checked as they come in, your library
// can be checked in the background, and a copy that turns out to be made from an MP3 or AAC
// can be swapped for a better one. The listening part is in spectrum.ts.
import { all, get, now, run } from "./db.ts";
import { log, message } from "./log.ts";
import { checkFile, suspicious, worthReplacing, type Check } from "./spectrum.ts";
import { qualityChoice, tick } from "./worker.ts";

// ---------- Settings ----------

export type FlacAction = "replace" | "mark";
const setting = (key: string) => get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value;
const setSetting = (key: string, value: string) =>
  run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);

export const flacCheckOn = () => setting("flac_check") !== "off";

// When the rules in spectrum.ts change, songs they flagged are checked again: the library check
// picks them up as not checked yet. 2: the high-quality rule needs a lower ceiling or a dead band.
const RULES = "2";
if (setting("flac_check_rules") !== RULES) {
  run(`UPDATE files SET fc_at = NULL, fc_upgrade = CASE WHEN fc_upgrade = 3 THEN 3 ELSE 0 END
       WHERE fc_verdict IN ('lossy-high', 'upsampled')`);
  setSetting("flac_check_rules", RULES);
}
export const flacAction = (): FlacAction => setting("flac_check_action") === "mark" ? "mark" : "replace";

export function saveFlacSettings(body: { on?: unknown; action?: unknown }) {
  if (body.on !== undefined && typeof body.on !== "boolean") throw new Error("on must be true or false");
  if (body.action !== undefined && body.action !== "replace" && body.action !== "mark") throw new Error("Unknown choice");
  if (body.on !== undefined) setSetting("flac_check", body.on ? "on" : "off");
  if (body.action !== undefined) {
    setSetting("flac_check_action", body.action);
    // "Just mark it" stops any search for a better copy; "find a better one" starts them.
    if (body.action === "mark") run("UPDATE files SET fc_upgrade = 0 WHERE fc_upgrade = 1");
    else {
      for (const f of all<{ track_id: string; fc_verdict: string; grab_id: number | null }>(
        "SELECT track_id, fc_verdict, grab_id FROM files WHERE fc_upgrade = 0")) {
        if (wantsBetter(f.fc_verdict, f.grab_id)) run("UPDATE files SET fc_upgrade = 1 WHERE track_id = ?", f.track_id);
      }
      kick();
    }
  }
}

const kick = () => void tick().catch((e) => log.warn(`Worker: ${message(e)}`));

// Whether Lodestar should look for a better copy of a file with this verdict. Not for a copy
// you chose or added yourself, and not when you asked for MP3s anyway.
export function wantsBetter(verdict: string | null, grabId: number | null): boolean {
  if (!worthReplacing(verdict) || flacAction() !== "replace" || qualityChoice() === "compact") return false;
  const grab = grabId === null ? undefined : get<{ chosen: number; indexer: string | null }>("SELECT chosen, indexer FROM grabs WHERE id = ?", grabId);
  return !grab || (!grab.chosen && grab.indexer !== "Your upload");
}

// ---------- Checking ----------

// Checks a file, never throwing: a file that can't be read is "unknown".
export async function checkSafely(path: string, durationS: number | null): Promise<Check> {
  try {
    return await checkFile(path, durationS);
  } catch (error) {
    log.warn(`FLAC check of ${path}: ${message(error)}`);
    return { verdict: "unknown", cutoffHz: null, sampleRate: null, note: "Couldn't read the file to check it" };
  }
}

export function saveCheck(trackId: string, check: Check, upgrade: number) {
  run("UPDATE files SET fc_verdict = ?, fc_cutoff = ?, fc_note = ?, fc_at = ?, fc_upgrade = ? WHERE track_id = ?",
    check.verdict, check.cutoffHz, check.note, now(), upgrade, trackId);
}

// ---------- Checking the whole library ----------

const scan = { running: false, stop: false, done: 0, total: 0, startedAt: 0 };
const PAUSE_MS = 1500;   // between songs, so streaming always comes first

// Not checked yet, or the file couldn't be read last time (InfiniDysk may have been busy).
const TODO = `(f.fc_at IS NULL OR (f.fc_verdict = 'unknown' AND f.fc_note LIKE 'Couldn''t read%'))`;
// Only songs in your stars: an unstarred song's file may linger a while, but isn't yours to check.
const STARRED = `EXISTS (SELECT 1 FROM stars s WHERE s.track_id = f.track_id AND s.removed_at IS NULL)`;
const unchecked = () => all<{ track_id: string; path: string; grab_id: number | null; duration_s: number | null }>(
  `SELECT f.track_id, f.path, f.grab_id, t.duration_s FROM files f JOIN tracks t ON t.id = f.track_id
   WHERE ${TODO} AND ${STARRED} AND lower(f.format) = 'flac' ORDER BY f.added_at DESC`);

export function startScan(): boolean {
  if (scan.running) return false;
  const todo = unchecked();
  Object.assign(scan, { running: true, stop: false, done: 0, total: todo.length, startedAt: now() });
  void (async () => {
    let found = 0;
    for (const f of todo) {
      if (scan.stop) break;
      // The file may have changed (replaced, unstarred) since the list was made.
      if (!get(`SELECT 1 FROM files f WHERE f.track_id = ? AND f.path = ? AND ${TODO}`, f.track_id, f.path)) { scan.done++; continue; }
      const check = await checkSafely(f.path, f.duration_s);
      const better = wantsBetter(check.verdict, f.grab_id);
      saveCheck(f.track_id, check, better ? 1 : 0);
      if (suspicious(check.verdict)) found++;
      scan.done++;
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    log.info(`FLAC check of the library: ${scan.done} of ${scan.total} checked, ${found} look suspicious${scan.stop ? " (stopped)" : ""}`);
    scan.running = false;
    kick();
  })().catch((e) => { scan.running = false; log.warn(`FLAC check of the library: ${message(e)}`); });
  return true;
}

export function stopScan() { scan.stop = true; }

// ---------- What the Settings page shows ----------

export function flacSummary() {
  const counts = get<{ checked: number; genuine: number; flagged: number; unknown: number; unchecked: number }>(
    `SELECT SUM(NOT ${TODO}) AS checked, SUM(fc_verdict = 'genuine') AS genuine,
            SUM(fc_verdict IN ('lossy', 'lossy-high', 'upsampled')) AS flagged, SUM(fc_verdict = 'unknown' AND NOT ${TODO}) AS unknown,
            SUM(${TODO}) AS unchecked
     FROM files f WHERE lower(format) = 'flac' AND ${STARRED}`)!;
  const flagged = all<{ track_id: string; title: string; artist_name: string; album_id: string; album: string; cover: string | null;
    fc_verdict: string; fc_cutoff: number | null; fc_note: string | null; fc_upgrade: number }>(
    `SELECT f.track_id, t.title, t.artist_name, t.album_id, a.title AS album, a.cover, f.fc_verdict, f.fc_cutoff, f.fc_note, f.fc_upgrade
     FROM files f JOIN tracks t ON t.id = f.track_id JOIN albums a ON a.id = t.album_id
     WHERE f.fc_verdict IN ('lossy', 'lossy-high', 'upsampled') AND ${STARRED} ORDER BY a.artist_name, a.title, t.disc, t.number`);
  return {
    on: flacCheckOn(), action: flacAction(),
    scan: { running: scan.running, done: scan.done, total: scan.total },
    counts: { checked: counts.checked ?? 0, genuine: counts.genuine ?? 0, flagged: counts.flagged ?? 0, unknown: counts.unknown ?? 0, unchecked: counts.unchecked ?? 0 },
    flagged: flagged.map((f) => ({
      trackId: f.track_id, title: f.title, artist: f.artist_name, albumId: f.album_id, album: f.album, cover: f.cover,
      check: checkView(f), upgrade: upgradeName(f.fc_upgrade),
    })),
  };
}

export type UpgradeState = "none" | "looking" | "none-found" | "kept";
export const upgradeName = (n: number): UpgradeState => (["none", "looking", "none-found", "kept"] as const)[n] ?? "none";
export const checkView = (f: { fc_verdict: string | null; fc_cutoff: number | null; fc_note: string | null }) =>
  f.fc_verdict ? { verdict: f.fc_verdict, cutoffHz: f.fc_cutoff, note: f.fc_note ?? "" } : null;

// ---------- One song: the picture, and what to do about it ----------

export class FlacError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(message: string, status: 400 | 404 | 409 = 400) { super(message); this.status = status; }
}

const fileOf = (trackId: string) => get<{ track_id: string; path: string; format: string | null; grab_id: number | null; fc_upgrade: number; duration_s: number | null }>(
  "SELECT f.track_id, f.path, f.format, f.grab_id, f.fc_upgrade, t.duration_s FROM files f JOIN tracks t ON t.id = f.track_id WHERE f.track_id = ?", trackId);

// Checks one song again and returns the picture too. Saves the verdict, but never starts
// a search by itself: that's what "Find a better copy" is for.
export async function spectrumFor(trackId: string) {
  const file = fileOf(trackId);
  if (!file) throw new FlacError("That song has no file yet", 404);
  if (!/\.flac$/i.test(file.path)) throw new FlacError("Only FLAC files can be checked", 409);
  let result;
  try { result = await checkFile(file.path, file.duration_s, true); }
  catch (e) { throw new FlacError(`Couldn't read the file: ${message(e)}`, 409); }
  const { picture, ...check } = result;
  const keep = file.fc_upgrade === 1 && !worthReplacing(check.verdict) ? 0 : file.fc_upgrade;
  saveCheck(trackId, check, keep);
  return { check, picture, upgrade: upgradeName(keep) };
}

export function findBetter(trackId: string) {
  const file = fileOf(trackId);
  if (!file) throw new FlacError("That song has no file yet", 404);
  run("UPDATE files SET fc_upgrade = 1 WHERE track_id = ?", trackId);
  run(`UPDATE album_search SET next_try_at = NULL, note = NULL
       WHERE album_id = (SELECT album_id FROM tracks WHERE id = ?)`, trackId);
  kick();
}

export function keepIt(trackId: string) {
  if (!fileOf(trackId)) throw new FlacError("That song has no file yet", 404);
  run("UPDATE files SET fc_upgrade = 3 WHERE track_id = ?", trackId);
}

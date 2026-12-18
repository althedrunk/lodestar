// Files that might be a song you're waiting for, held back for you to say.
//
// Catalogues sometimes name a song differently from the release ("I'll Never Love" for "I'll
// Never Love Again"), so its file can't be matched by name. When a release leaves a starred song
// without a file and holds a file nobody claimed that runs the same length, that file is kept
// rather than removed, and the Import page asks whether it's the song. Yes links it; no lets it go,
// and that file title is never offered for that song again.
import { all, get, now, run, type TrackRow } from "./db.ts";
import type { AudioFile } from "./tags.ts";

const SAME_LENGTH_S = 3;

export interface LookalikeRow {
  id: number; track_id: string; grab_id: number | null; item_id: string | null; path: string; dysk_path: string;
  title: string; duration_s: number | null; format: string | null; bitrate: number | null; sample_rate: number | null;
  bit_depth: number | null; size: number | null; created_at: number;
}

// Pairs each missing song with the unclaimed file closest to it in length, each file once.
export function findLookalikes(files: AudioFile[], claimed: Iterable<AudioFile>, missing: TrackRow[]) {
  const used = new Set(claimed);
  const pairs: Array<{ track: TrackRow; file: AudioFile; off: number }> = [];
  for (const track of missing) {
    if (!track.duration_s || pending(track.id)) continue;
    const noes = saidNo(track.id);
    for (const file of files) {
      if (used.has(file) || !file.durationS || noes.has(titleKey(fileTitle(file)))) continue;
      const off = Math.abs(file.durationS - track.duration_s);
      if (off <= SAME_LENGTH_S) pairs.push({ track, file, off });
    }
  }
  pairs.sort((a, b) => a.off - b.off);
  const out: Array<{ track: TrackRow; file: AudioFile }> = [];
  const tracks = new Set<string>();
  for (const p of pairs) {
    if (tracks.has(p.track.id) || used.has(p.file)) continue;
    tracks.add(p.track.id);
    used.add(p.file);
    out.push(p);
  }
  return out;
}

// Titles compared loosely: "To The End Of The Earth", "to the end of the earth" and
// "To.The.End.Of.The.Earth" are the same file wherever it turns up.
const titleKey = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const saidNo = (trackId: string) =>
  new Set(all<{ title_key: string }>("SELECT title_key FROM lookalike_noes WHERE track_id = ?", trackId).map((r) => r.title_key));
export function rememberNo(row: { track_id: string; title: string }) {
  const key = titleKey(row.title);
  if (key) run("INSERT OR IGNORE INTO lookalike_noes (track_id, title_key, said_at) VALUES (?, ?, ?)", row.track_id, key, now());
}

const pending = (trackId: string) => !!get("SELECT 1 FROM lookalikes WHERE track_id = ?", trackId);

const fileTitle = (file: AudioFile) =>
  file.title?.trim() || file.entry.name.replace(/\.[^.]+$/, "").replace(/^\s*\d+\s*[-._]?\s*/, "");

export function holdLookalikes(grabId: number, pairs: Array<{ track: TrackRow; file: AudioFile }>) {
  for (const { track, file } of pairs) {
    run(`INSERT INTO lookalikes (track_id, grab_id, item_id, path, dysk_path, title, duration_s, format, bitrate, sample_rate, bit_depth, size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      track.id, grabId, file.entry.item_id ?? null, file.path, file.entry.path, fileTitle(file), file.durationS ?? null,
      file.format, file.bitrate, file.sampleRate, file.bitDepth, file.entry.size ?? null, now());
  }
}

export const lookalikesForGrab = (grabId: number) =>
  get<{ n: number }>("SELECT COUNT(*) AS n FROM lookalikes WHERE grab_id = ?", grabId)?.n ?? 0;

export const lookalikeCount = () => get<{ n: number }>("SELECT COUNT(*) AS n FROM lookalikes")?.n ?? 0;

// Held files whose question has gone away: the song found a file another way, or was unstarred.
export const settledLookalikes = () => all<LookalikeRow>(
  `SELECT l.* FROM lookalikes l LEFT JOIN stars s ON s.track_id = l.track_id
   WHERE s.track_id IS NULL OR s.removed_at IS NOT NULL OR EXISTS (SELECT 1 FROM files f WHERE f.track_id = l.track_id)`);

// For the Import page.
export function listLookalikes() {
  return all<LookalikeRow & {
    song: string; number: number; disc: number; song_s: number | null; album_id: string;
    album_title: string; album_artist: string; album_cover: string | null; release: string | null;
  }>(
    `SELECT l.*, t.title AS song, t.number, t.disc, t.duration_s AS song_s, a.id AS album_id, a.title AS album_title,
            a.artist_name AS album_artist, a.cover AS album_cover, g.release
     FROM lookalikes l JOIN tracks t ON t.id = l.track_id JOIN albums a ON a.id = t.album_id
     LEFT JOIN grabs g ON g.id = l.grab_id
     WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.track_id = l.track_id)
     ORDER BY l.created_at DESC`,
  ).map((r) => ({
    id: r.id,
    release: r.release,
    file: { title: r.title, name: r.dysk_path.slice(r.dysk_path.lastIndexOf("/") + 1), durationS: r.duration_s, format: r.format },
    song: { id: r.track_id, title: r.song, number: r.number, disc: r.disc, durationS: r.song_s },
    album: { id: r.album_id, title: r.album_title, artist: r.album_artist, cover: r.album_cover },
    at: r.created_at,
  }));
}

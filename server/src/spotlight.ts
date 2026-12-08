// The Home page's spotlight: a few albums worth a look today, the most interesting first.
// Jump back in leads while you're mid-listen; otherwise a new release from one of your
// artists, what you played this week in an earlier year, or a favourite gone quiet.
import { all, get, now, type AlbumRow } from "./db.ts";
import { cachedNewReleases } from "./discover.ts";

export type SpotKind = "jump" | "new" | "onthisday" | "forgotten";
export interface SpotAlbum {
  id: string; title: string; artist: string; artistId: string | null; type: string | null;
  year: number | null; cover: string | null; trackCount: number | null; durationS: number | null;
}
export interface Spot { kind: SpotKind; kicker: string; note: string | null; album: SpotAlbum }

const DAY = 86400_000;
const view = (a: AlbumRow): SpotAlbum => ({
  id: a.id, title: a.title, artist: a.artist_name, artistId: a.artist_id, type: a.record_type, year: a.year,
  cover: a.cover, trackCount: a.track_count, durationS: a.duration_s,
});
const albumRow = (id: string) => get<AlbumRow>("SELECT * FROM albums WHERE id = ?", id);
const dayMonth = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const monthYear = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

// Stays the same all day, so the spotlight doesn't change on every visit.
function today(): number {
  let h = 2166136261;
  for (const ch of new Date().toISOString().slice(0, 10)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function jumpBackIn(): { spot: Spot; at: number } | null {
  const last = get<{ album_id: string; at: number }>(
    "SELECT t.album_id, p.played_at AS at FROM plays p JOIN tracks t ON t.id = p.track_id ORDER BY p.played_at DESC LIMIT 1")
    ?? get<{ album_id: string; at: number }>(
    `SELECT t.album_id, 0 AS at FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE s.removed_at IS NULL ORDER BY s.starred_at DESC LIMIT 1`);
  const album = last && albumRow(last.album_id);
  return album ? { spot: { kind: "jump", kicker: "Jump back in", note: null, album: view(album) }, at: last.at } : null;
}

// The newest release from your artists in the last six weeks that you haven't starred from.
function newRelease(): Spot | null {
  const since = new Date(now() - 42 * DAY).toISOString().slice(0, 10);
  for (const r of cachedNewReleases() ?? []) {
    if (r.released < since) continue;
    if (get("SELECT 1 FROM stars s JOIN tracks t ON t.id = s.track_id WHERE t.album_id = ? AND s.removed_at IS NULL", r.id)) continue;
    const released = Date.parse(r.released);
    return {
      kind: "new", kicker: `New from ${r.artist}`,
      note: Number.isFinite(released) ? `Out ${dayMonth(released)}` : null,
      album: { id: r.id, title: r.title, artist: r.artist, artistId: r.artistId, type: r.type,
        year: Number(r.released.slice(0, 4)) || null, cover: r.cover, trackCount: null, durationS: null },
    };
  }
  return null;
}

// The album you played most within three days of today's date, in any earlier year.
function onThisDay(): Spot | null {
  const row = get<{ album_id: string; n: number; at: number }>(
    `SELECT t.album_id, COUNT(*) AS n, MAX(l.played_at) AS at FROM listens l JOIN tracks t ON t.id = l.track_id
     WHERE l.played_at < ? AND l.skipped = 0
       AND MIN(ABS(CAST(strftime('%j', l.played_at / 1000, 'unixepoch') AS INTEGER) - CAST(strftime('%j', 'now') AS INTEGER)),
               366 - ABS(CAST(strftime('%j', l.played_at / 1000, 'unixepoch') AS INTEGER) - CAST(strftime('%j', 'now') AS INTEGER))) <= 3
     GROUP BY t.album_id HAVING n >= 3 ORDER BY n DESC, at DESC LIMIT 1`,
    now() - 300 * DAY,
  );
  const album = row && albumRow(row.album_id);
  if (!album) return null;
  const year = new Date(row.at).getFullYear();
  return { kind: "onthisday", kicker: `This week in ${year}`, note: `You played it ${times(row.n)} around now in ${year}`, album: view(album) };
}

// An album you starred a while back and haven't played for weeks. A different one each day.
function forgotten(): Spot | null {
  const rows = all<{ album_id: string; starred: number; last: number | null }>(
    `SELECT t.album_id, MIN(s.starred_at) AS starred,
       (SELECT MAX(p.played_at) FROM plays p JOIN tracks t2 ON t2.id = p.track_id WHERE t2.album_id = t.album_id) AS last
     FROM stars s JOIN tracks t ON t.id = s.track_id WHERE s.removed_at IS NULL
     GROUP BY t.album_id HAVING starred < ? AND (last IS NULL OR last < ?) ORDER BY t.album_id`,
    now() - 30 * DAY, now() - 45 * DAY,
  );
  if (!rows.length) return null;
  const row = rows[today() % rows.length]!;
  const album = albumRow(row.album_id);
  if (!album) return null;
  const note = row.last ? `Last played in ${monthYear(row.last)}` : `Starred in ${monthYear(row.starred)}, not played since`;
  return { kind: "forgotten", kicker: "Not played in a while", note, album: view(album) };
}

export function spotlights(): Spot[] {
  const jump = jumpBackIn();
  const midListen = jump && now() - jump.at < 3 * 3600_000;
  const list = [midListen ? jump.spot : null, newRelease(), onThisDay(), forgotten(), jump?.spot ?? null];
  const seen = new Set<string>();
  return list.filter((s): s is Spot => {
    if (!s || seen.has(s.album.id)) return false;
    seen.add(s.album.id);
    return true;
  });
}

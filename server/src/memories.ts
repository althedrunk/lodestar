// What your listening history (Spotify, Last.fm, ListenBrainz, and Lodestar's own plays) can do
// beyond Stats: Discover sections of songs you loved elsewhere, songs you've drifted away from
// and what you play at this time of day; skips to steer clear of; and milestones.
//
// History only has names, so each song is matched to the catalogue once and remembered
// (history_songs). A song you've starred is used as it is, so it plays in full.
import * as deezer from "./catalog/deezer.ts";
import { all, get, matchKey, now, run } from "./db.ts";
import { log, message } from "./log.ts";
import { inTurn, offsetFinder, zoneOrUtc } from "./stats.ts";

const DAY = 24 * 3600 * 1000;
const FOUND_TTL = 90 * DAY;
const MISSING_TTL = 14 * DAY;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface Song {
  id: string; title: string; artist: string; artistId: string; durationS: number | null;
  album: { id: string; title: string; cover: string | null } | null;
}
export interface HistorySong extends Song { because: string; listens: number; lastPlayed: number; starred: boolean }
interface Row { key: string; artist: string; title: string; n: number; last: number }

const count = (n: number) => n.toLocaleString("en-GB");
const monthYear = (ms: number) => { const d = new Date(ms); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

// ---------- Skips
// Spotify notes when you skipped a song. A song you skip at least half the time (three listens
// or more), or an artist you skip that often over twenty, is left out of anything picked for you.
export function skips() {
  const songs = new Set(all<{ key: string }>(
    `SELECT match_key AS key FROM listens GROUP BY match_key HAVING COUNT(*) >= 3 AND AVG(skipped) >= 0.5`).map((r) => r.key));
  const artists = new Set(all<{ artist: string }>(
    `SELECT lower(artist) AS artist FROM listens GROUP BY lower(artist) HAVING COUNT(*) >= 20 AND AVG(skipped) >= 0.5`).map((r) => r.artist));
  return {
    songs, artists,
    skipped: (artist: string, title: string) => songs.has(matchKey(artist, title)) || artists.has(artist.toLowerCase()),
  };
}

// ---------- History songs as catalogue songs

// Your stars by song, so a history song you already have is played from your library.
function starredSongs(): Map<string, Song> {
  const rows = all<{ id: string; title: string; artist_name: string; duration_s: number | null; album_id: string; album_title: string | null; cover: string | null; artist_id: string | null }>(
    `SELECT t.id, t.title, t.artist_name, t.duration_s, t.album_id, a.title AS album_title, a.cover, a.artist_id
     FROM stars s JOIN tracks t ON t.id = s.track_id LEFT JOIN albums a ON a.id = t.album_id WHERE s.removed_at IS NULL`);
  return new Map(rows.map((r) => [matchKey(r.artist_name, r.title), {
    id: r.id, title: r.title, artist: r.artist_name, artistId: r.artist_id ?? "", durationS: r.duration_s,
    album: { id: r.album_id, title: r.album_title ?? "", cover: r.cover },
  }]));
}

async function catalogueSong(row: Row): Promise<Song | null> {
  const cached = get<{ track_id: string | null; song: string | null; looked_at: number }>(
    "SELECT track_id, song, looked_at FROM history_songs WHERE match_key = ?", row.key);
  if (cached && cached.looked_at > now() - (cached.track_id ? FOUND_TTL : MISSING_TTL))
    return cached.song ? JSON.parse(cached.song) as Song : null;
  try {
    const song = await deezer.findSong(row.artist, row.title);
    run(`INSERT INTO history_songs (match_key, track_id, song, looked_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(match_key) DO UPDATE SET track_id = excluded.track_id, song = excluded.song, looked_at = excluded.looked_at`,
      row.key, song?.id ?? null, song ? JSON.stringify(song) : null, now());
    return song;
  } catch (e) {
    log.warn(`Finding "${row.artist} - ${row.title}": ${message(e)}`);
    return cached?.song ? JSON.parse(cached.song) as Song : null;
  }
}

// Turns rows into songs, in order, keeping those the catalogue knows, up to want.
async function songsFor(rows: Row[], want: number, because: (r: Row) => string, onlyNew = false): Promise<HistorySong[]> {
  const starred = starredSongs();
  const starredIds = new Set([...starred.values()].map((s) => s.id));
  const found = await inTurn(rows.slice(0, Math.ceil(want * 1.5)), async (r) => {
    const own = starred.get(r.key);
    if (own) return onlyNew ? null : { song: own, row: r, starred: true };
    const song = await catalogueSong(r);
    return song ? { song, row: r, starred: starredIds.has(song.id) } : null;
  }, 2);
  const seen = new Set<string>();
  const out: HistorySong[] = [];
  for (const f of found) {
    if (!f || seen.has(f.song.id) || (onlyNew && f.starred)) continue;
    seen.add(f.song.id);
    out.push({ ...f.song, because: because(f.row), listens: f.row.n, lastPlayed: f.row.last, starred: f.starred });
  }
  return out.slice(0, want);
}

const shuffled = <T>(list: T[], random: () => number) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
};

// ---------- Discover sections

// The songs you played most elsewhere that aren't in your stars yet: star them and Lodestar
// fetches them. Most played first.
export async function favourites(): Promise<HistorySong[]> {
  const { skipped } = skips();
  const starred = starredSongs();
  const rows = all<Row>(
    `SELECT match_key AS key, MAX(artist) AS artist, MAX(title) AS title, COUNT(*) AS n, MAX(played_at) AS last
     FROM listens WHERE source != 'lodestar' AND skipped = 0 GROUP BY match_key HAVING n >= 3 ORDER BY n DESC LIMIT 300`)
    .filter((r) => !starred.has(r.key) && !skipped(r.artist, r.title));
  return songsFor(rows, 24, (r) => `Played ${count(r.n)} times`, true);
}

// Songs you played a lot but not for over a year. A different handful each day.
export async function forgotten(random: () => number): Promise<HistorySong[]> {
  const { skipped } = skips();
  const rows = all<Row>(
    `SELECT match_key AS key, MAX(artist) AS artist, MAX(title) AS title, COUNT(*) AS n, MAX(played_at) AS last
     FROM listens WHERE skipped = 0 GROUP BY match_key HAVING n >= 5 AND last < ? ORDER BY n DESC LIMIT 60`, now() - 365 * DAY)
    .filter((r) => !skipped(r.artist, r.title));
  return songsFor(shuffled(rows, random), 16, (r) => `${count(r.n)} plays, last in ${monthYear(r.last)}`);
}

// The part of the week it is where you are: weekday or weekend, morning to night. Up to 5am
// counts as the night before, and Friday evening on is the weekend.
export function momentNow(tz?: string, at = now()) {
  const offset = offsetFinder(zoneOrUtc(tz));
  return momentOf(at, offset);
}
function momentOf(at: number, offset: (ts: number) => number) {
  const local = new Date(at + offset(at));
  const h = local.getUTCHours();
  const shifted = new Date(at + offset(at) - 5 * 3600_000);
  const day = (shifted.getUTCDay() + 6) % 7;          // Monday 0
  const part = h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 22 ? "evening" : "night";
  const weekend = day >= 5 || (day === 4 && (part === "evening" || part === "night"));
  const id = `${weekend ? "weekend" : "weekday"}-${part}`;
  const name = weekend ? `weekend ${part}s` : part === "night" ? "weeknights" : `weekday ${part}s`;
  return { id, name };
}

// What you play at this time of the week more than at others: the songs most played in this
// part of the week, favouring ones that belong to it rather than ones you play all the time.
export async function moment(tz: string | undefined, random: () => number): Promise<{ title: string; slot: string; items: HistorySong[] }> {
  const offset = offsetFinder(zoneOrUtc(tz));
  const slot = momentOf(now(), offset);
  const { skipped } = skips();
  const tally = new Map<string, { row: Row; inSlot: number }>();
  for (const l of all<{ key: string; artist: string; title: string; played_at: number }>(
    "SELECT match_key AS key, artist, title, played_at FROM listens WHERE skipped = 0")) {
    const t = tally.get(l.key) ?? { row: { key: l.key, artist: l.artist, title: l.title, n: 0, last: 0 }, inSlot: 0 };
    t.row.n++;
    if (l.played_at > t.row.last) t.row.last = l.played_at;
    if (momentOf(l.played_at, offset).id === slot.id) t.inSlot++;
    tally.set(l.key, t);
  }
  const ranked = [...tally.values()]
    .filter((t) => t.inSlot >= 3 && !skipped(t.row.artist, t.row.title))
    .map((t) => ({ ...t, score: t.inSlot * Math.sqrt(t.inSlot / t.row.n) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 50);
  const inSlot = new Map(ranked.map((t) => [t.row.key, t.inSlot]));
  const items = await songsFor(shuffled(ranked.map((t) => t.row), random), 20, (r) => `${count(inSlot.get(r.key) ?? 0)} plays on ${slot.name}`);
  return { title: `Your ${slot.name}`, slot: slot.id, items };
}

// ---------- Milestones

const ARTIST_MARKS = [10, 100, 250, 500, 1000, 2500, 5000, 10000];
const ALL_MARKS = [1000, 5000, 10000, 25000, 50000, 100000, 250000, 500000];

// An artist in your history: how much, since when, and the round numbers along the way.
export function artistHistory(name: string) {
  const who = name.toLowerCase();
  const total = get<{ n: number; ms: number }>(
    "SELECT COUNT(*) AS n, IFNULL(SUM(IFNULL(ms_played, 210000)), 0) AS ms FROM listens WHERE lower(artist) = ?", who)!;
  if (!total.n) return null;
  const nth = (n: number) => get<{ title: string; played_at: number }>(
    "SELECT title, played_at FROM listens WHERE lower(artist) = ? ORDER BY played_at LIMIT 1 OFFSET ?", who, n - 1);
  const first = nth(1)!;
  const last = get<{ title: string; played_at: number }>("SELECT title, played_at FROM listens WHERE lower(artist) = ? ORDER BY played_at DESC LIMIT 1", who)!;
  const top = get<{ title: string; n: number }>(
    "SELECT MAX(title) AS title, COUNT(*) AS n FROM listens WHERE lower(artist) = ? GROUP BY match_key ORDER BY n DESC LIMIT 1", who)!;
  const milestones = ARTIST_MARKS.filter((m) => m > 1 && m <= total.n).map((m) => {
    const at = nth(m)!;
    return { n: m, title: at.title, at: at.played_at };
  });
  return {
    listens: total.n, minutes: Math.round(total.ms / 60_000),
    first: { title: first.title, at: first.played_at },
    last: { title: last.title, at: last.played_at },
    top: { title: top.title, listens: top.n },
    milestones,
  };
}

// Round numbers reached between from and to: your own listen counts, and those of the artists
// you played most then. Oldest first, six at most.
export function milestonesBetween(from: number, to: number, artists: string[]) {
  const out: Array<{ kind: "all" | "artist" | "first"; n: number; artist: string | null; title: string; at: number }> = [];
  const before = get<{ n: number }>("SELECT COUNT(*) AS n FROM listens WHERE played_at < ?", from)!.n;
  const upTo = before + get<{ n: number }>("SELECT COUNT(*) AS n FROM listens WHERE played_at >= ? AND played_at < ?", from, to)!.n;
  for (const m of ALL_MARKS.filter((m) => m > before && m <= upTo)) {
    const at = get<{ title: string; artist: string; played_at: number }>(
      "SELECT title, artist, played_at FROM listens ORDER BY played_at LIMIT 1 OFFSET ?", m - 1);
    if (at) out.push({ kind: "all", n: m, artist: at.artist, title: at.title, at: at.played_at });
  }
  for (const name of artists.slice(0, 5)) {
    const who = name.toLowerCase();
    const first = get<{ title: string; artist: string; played_at: number }>(
      "SELECT title, artist, played_at FROM listens WHERE lower(artist) = ? ORDER BY played_at LIMIT 1", who);
    if (first && first.played_at >= from && first.played_at < to && from > 0)
      out.push({ kind: "first", n: 1, artist: first.artist, title: first.title, at: first.played_at });
    const had = get<{ n: number }>("SELECT COUNT(*) AS n FROM listens WHERE lower(artist) = ? AND played_at < ?", who, from)!.n;
    const has = get<{ n: number }>("SELECT COUNT(*) AS n FROM listens WHERE lower(artist) = ? AND played_at < ?", who, to)!.n;
    const mark = ARTIST_MARKS.filter((m) => m >= 100 && m > had && m <= has).at(-1);
    if (mark) {
      const at = get<{ title: string; artist: string; played_at: number }>(
        "SELECT title, artist, played_at FROM listens WHERE lower(artist) = ? ORDER BY played_at LIMIT 1 OFFSET ?", who, mark - 1);
      if (at) out.push({ kind: "artist", n: mark, artist: at.artist, title: at.title, at: at.played_at });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 6);
}

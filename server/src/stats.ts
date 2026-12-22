// Stats: what you've listened to, from Lodestar's own plays and any imported history. Times are
// worked out in the listener's own time zone (the browser says which), so "when you listen"
// and streaks match their days, not the server's.
import * as deezer from "./catalog/deezer.ts";
import { all, get, now, run } from "./db.ts";
import { log, message } from "./log.ts";
import { milestonesBetween } from "./memories.ts";

const DAY = 24 * 3600 * 1000;
// Last.fm and ListenBrainz don't say how long a listen lasted; a typical song is about 3½ minutes.
const TYPICAL_MS = 210_000;
const ART_TTL = 30 * DAY;

export function zoneOrUtc(tz: string | undefined): string {
  if (!tz) return "UTC";
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return tz; } catch { return "UTC"; }
}

// Offsets change twice a year at most, so one lookup per hour of history is plenty.
export function offsetFinder(zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const cache = new Map<number, number>();
  return (ts: number) => {
    const hour = Math.floor(ts / 3_600_000);
    let offset = cache.get(hour);
    if (offset === undefined) {
      const p = Object.fromEntries(parts.formatToParts(new Date(hour * 3_600_000)).map((x) => [x.type, x.value]));
      offset = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - hour * 3_600_000;
      cache.set(hour, offset);
    }
    return offset;
  };
}

type Period = { id: string; from: number; to: number; bucket: "day" | "month" };

function periodFor(id: string, offsetOf: (ts: number) => number): Period {
  const t = now();
  const localNow = new Date(t + offsetOf(t));
  const yearStart = (y: number) => { const l = Date.UTC(y, 0, 1); return l - offsetOf(l); };
  if (id === "30d") return { id, from: t - 30 * DAY, to: t, bucket: "day" };
  if (id === "all") return { id, from: 0, to: t, bucket: "month" };
  const year = id === "year" ? localNow.getUTCFullYear() : Number(id);
  if (Number.isInteger(year) && year > 1990 && year <= localNow.getUTCFullYear()) {
    return { id: String(year), from: yearStart(year), to: Math.min(t, yearStart(year + 1)), bucket: "month" };
  }
  return { id: "all", from: 0, to: t, bucket: "month" };
}

interface ArtRow { catalog_id: string | null; picture: string | null; looked_at: number }

// Finds (once, then remembers) a picture and a page to link to for a name from history.
export async function art(kind: "artist" | "album" | "track", artist: string, title?: string) {
  const key = `${artist.toLowerCase()}|${(title ?? "").toLowerCase()}`;
  // Albums you've starred are already in the catalogue cache.
  if (kind === "album") {
    const own = get<{ id: string; cover: string | null }>(
      "SELECT id, cover FROM albums WHERE lower(title) = ? AND lower(artist_name) = ? AND cover IS NOT NULL LIMIT 1", (title ?? "").toLowerCase(), artist.toLowerCase());
    if (own) return { id: own.id, picture: own.cover };
  }
  const cached = get<ArtRow>("SELECT * FROM art_lookup WHERE kind = ? AND key = ?", kind, key);
  // Nothing found is asked again after a day, in case the catalogue was just busy.
  const fresh = cached && cached.looked_at > now() - (cached.picture ? ART_TTL : DAY);
  if (fresh) return { id: cached.catalog_id, picture: cached.picture };
  try {
    const found = await deezer.findPicture(kind, artist, title);
    // A song links to its album: there's no page for a single song.
    const id = kind === "track" ? found?.albumId ?? null : found?.id ?? null;
    run(`INSERT INTO art_lookup (kind, key, catalog_id, picture, looked_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(kind, key) DO UPDATE SET catalog_id = excluded.catalog_id, picture = excluded.picture, looked_at = excluded.looked_at`,
      kind, key, id, found?.picture ?? null, now());
    return { id, picture: found?.picture ?? null };
  } catch (e) {
    log.warn(`Stats picture for ${artist}: ${message(e)}`);
    return { id: cached?.catalog_id ?? null, picture: cached?.picture ?? null };
  }
}

// A few at a time, so the catalogue isn't asked for thirty things at once.
export async function inTurn<T, R>(items: T[], work: (item: T) => Promise<R>, width = 5): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i]!); }
  }));
  return out;
}

export async function stats(periodId: string, tz?: string) {
  const zone = zoneOrUtc(tz);
  const offsetOf = offsetFinder(zone);
  const p = periodFor(periodId, offsetOf);
  const where = "played_at >= ? AND played_at < ?";
  const span = [p.from, p.to] as const;

  const totals = get<{ listens: number; ms: number; estimated: number; artists: number; songs: number; albums: number }>(
    `SELECT COUNT(*) AS listens, IFNULL(SUM(IFNULL(ms_played, ${TYPICAL_MS})), 0) AS ms, IFNULL(SUM(ms_played IS NULL), 0) AS estimated,
       COUNT(DISTINCT lower(artist)) AS artists, COUNT(DISTINCT match_key) AS songs,
       COUNT(DISTINCT CASE WHEN album IS NOT NULL THEN lower(album) || '|' || lower(artist) END) AS albums
     FROM listens WHERE ${where}`, ...span)!;

  // Years with any listening, newest first, for the period picker.
  const bounds = get<{ first: number | null; last: number | null }>("SELECT MIN(played_at) AS first, MAX(played_at) AS last FROM listens")!;
  const years: number[] = [];
  if (bounds.first !== null && bounds.last !== null) {
    const firstYear = new Date(bounds.first + offsetOf(bounds.first)).getUTCFullYear();
    const lastYear = new Date(bounds.last + offsetOf(bounds.last)).getUTCFullYear();
    for (let y = lastYear; y >= firstYear; y--) years.push(y);
  }
  const empty = {
    zone, period: p.id, years, totals: { ...totals, minutes: 0, estimated: false }, timeline: [], artists: [], songs: [], albums: [],
    week: [] as number[][], facts: {}, sources: {}, firstEver: bounds.first,
  };
  if (!totals.listens) return empty;

  // Local day, hour and weekday for each listen in the period.
  const times = all<{ played_at: number; ms: number }>(`SELECT played_at, IFNULL(ms_played, ${TYPICAL_MS}) AS ms FROM listens WHERE ${where}`, ...span);
  const week = Array.from({ length: 7 }, () => new Array(24).fill(0) as number[]);   // Monday first
  const perDay = new Map<string, number>();
  const perBucket = new Map<string, { listens: number; ms: number }>();
  for (const t of times) {
    const local = new Date(t.played_at + offsetOf(t.played_at));
    const day = local.toISOString().slice(0, 10);
    week[(local.getUTCDay() + 6) % 7]![local.getUTCHours()]!++;
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const bucket = p.bucket === "day" ? day : day.slice(0, 7);
    const b = perBucket.get(bucket) ?? { listens: 0, ms: 0 };
    b.listens++; b.ms += t.ms;
    perBucket.set(bucket, b);
  }

  // Every day or month in the period, including quiet ones.
  const timeline: Array<{ key: string; listens: number; minutes: number }> = [];
  const firstLocal = new Date((p.from || (bounds.first ?? p.to)) + offsetOf(p.from || (bounds.first ?? p.to)));
  const lastLocal = new Date(p.to - 1 + offsetOf(p.to - 1));
  if (p.bucket === "day") {
    for (let d = Date.UTC(firstLocal.getUTCFullYear(), firstLocal.getUTCMonth(), firstLocal.getUTCDate()); d <= lastLocal.getTime(); d += DAY) {
      const key = new Date(d).toISOString().slice(0, 10);
      const b = perBucket.get(key);
      timeline.push({ key, listens: b?.listens ?? 0, minutes: Math.round((b?.ms ?? 0) / 60_000) });
    }
  } else {
    for (let y = firstLocal.getUTCFullYear(), m = firstLocal.getUTCMonth(); y < lastLocal.getUTCFullYear() || (y === lastLocal.getUTCFullYear() && m <= lastLocal.getUTCMonth()); m === 11 ? (y++, m = 0) : m++) {
      const key = `${y}-${String(m + 1).padStart(2, "0")}`;
      const b = perBucket.get(key);
      timeline.push({ key, listens: b?.listens ?? 0, minutes: Math.round((b?.ms ?? 0) / 60_000) });
    }
  }

  // Streaks, the busiest day and how many days had music.
  const days = [...perDay.keys()].sort();
  let streak = { days: 0, from: "", to: "" }, run_ = { days: 0, from: "" };
  for (let i = 0; i < days.length; i++) {
    const continues = i > 0 && Date.parse(days[i]!) - Date.parse(days[i - 1]!) === DAY;
    run_ = continues ? { days: run_.days + 1, from: run_.from } : { days: 1, from: days[i]! };
    if (run_.days > streak.days) streak = { days: run_.days, from: run_.from, to: days[i]! };
  }
  const busiest = [...perDay.entries()].reduce((a, b) => (b[1] > a[1] ? b : a));
  const hours = week.reduce((acc, row) => row.map((v, h) => v + acc[h]!), new Array(24).fill(0) as number[]);
  const topHour = hours.indexOf(Math.max(...hours));

  const topArtists = all<{ artist: string; listens: number; ms: number }>(
    `SELECT MAX(artist) AS artist, COUNT(*) AS listens, SUM(IFNULL(ms_played, ${TYPICAL_MS})) AS ms FROM listens WHERE ${where}
     GROUP BY lower(artist) ORDER BY listens DESC LIMIT 10`, ...span);
  const topSongs = all<{ title: string; artist: string; listens: number }>(
    `SELECT MAX(title) AS title, MAX(artist) AS artist, COUNT(*) AS listens FROM listens WHERE ${where}
     GROUP BY match_key ORDER BY listens DESC LIMIT 10`, ...span);
  const topAlbums = all<{ album: string; artist: string; listens: number }>(
    `SELECT MAX(album) AS album, MAX(artist) AS artist, COUNT(*) AS listens FROM listens WHERE ${where} AND album IS NOT NULL
     GROUP BY lower(album), lower(artist) ORDER BY listens DESC LIMIT 10`, ...span);
  const repeat = get<{ title: string; artist: string; n: number; day: string }>(
    `SELECT MAX(title) AS title, MAX(artist) AS artist, COUNT(*) AS n, date(played_at / 1000, 'unixepoch') AS day FROM listens WHERE ${where}
     GROUP BY match_key, day ORDER BY n DESC LIMIT 1`, ...span);
  const skipped = get<{ title: string; artist: string; n: number }>(
    `SELECT MAX(title) AS title, MAX(artist) AS artist, COUNT(*) AS n FROM listens WHERE ${where} AND skipped = 1
     GROUP BY match_key ORDER BY n DESC LIMIT 1`, ...span);
  const newArtists = p.from > 0 ? get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (SELECT MIN(played_at) AS first FROM listens GROUP BY lower(artist)) WHERE first >= ? AND first < ?`, ...span)!.n : null;
  const firstInPeriod = get<{ title: string; artist: string; played_at: number }>(
    `SELECT title, artist, played_at FROM listens WHERE ${where} ORDER BY played_at LIMIT 1`, ...span);
  const sources = Object.fromEntries(all<{ source: string; n: number }>(
    `SELECT source, COUNT(*) AS n FROM listens WHERE ${where} GROUP BY source`, ...span).map((r) => [r.source, r.n]));

  // One after another in small groups: the catalogue allows about ten requests a second.
  const artistArt = await inTurn(topArtists, (a) => art("artist", a.artist), 3);
  const songArt = await inTurn(topSongs, (s) => art("track", s.artist, s.title), 3);
  const albumArt = await inTurn(topAlbums, (a) => art("album", a.artist, a.album), 3);

  const periodDays = Math.max(1, Math.round((p.to - (p.from || (bounds.first ?? p.to))) / DAY));
  return {
    zone, period: p.id, years, firstEver: bounds.first,
    totals: { ...totals, minutes: Math.round(totals.ms / 60_000), estimated: totals.estimated > totals.listens / 2 },
    timeline,
    artists: topArtists.map((a, i) => ({ name: a.artist, listens: a.listens, minutes: Math.round(a.ms / 60_000), id: artistArt[i]!.id, picture: artistArt[i]!.picture })),
    songs: topSongs.map((s, i) => ({ title: s.title, artist: s.artist, listens: s.listens, albumId: songArt[i]!.id, cover: songArt[i]!.picture })),
    albums: topAlbums.map((a, i) => ({ title: a.album, artist: a.artist, listens: a.listens, id: albumArt[i]!.id, cover: albumArt[i]!.picture })),
    week,
    facts: {
      daysListened: perDay.size, periodDays,
      perDay: Math.round((totals.listens / periodDays) * 10) / 10,
      streak,
      busiestDay: { day: busiest[0], listens: busiest[1] },
      topHour,
      onRepeat: repeat && repeat.n >= 3 ? { title: repeat.title, artist: repeat.artist, times: repeat.n, day: repeat.day } : null,
      mostSkipped: skipped && skipped.n >= 3 ? { title: skipped.title, artist: skipped.artist, times: skipped.n } : null,
      newArtists,
      first: firstInPeriod ? { title: firstInPeriod.title, artist: firstInPeriod.artist, at: firstInPeriod.played_at } : null,
      milestones: milestonesBetween(p.from, p.to, topArtists.map((x) => x.artist)),
    },
    sources,
  };
}

// Lyrics, from LRCLIB (lrclib.net): a free, open lyrics database with no key, mostly time-synced.
// Looked up once per song and kept, so each song costs LRCLIB one request. A miss is kept for a
// week before asking again.

import { get, now, run } from "./db.ts";
import { request, HttpError } from "./http.ts";
import { log } from "./log.ts";

const BASE = "https://lrclib.net/api";
// LRCLIB asks apps to say who they are.
const HEADERS = { "User-Agent": "Lodestar (https://github.com/althedrunk/lodestar)" };
const RETRY_MS = 7 * 24 * 3600_000;

export interface Song { title: string; artist: string; album?: string | null; durationS?: number | null }
export interface LyricLine { at: number; text: string }
export interface Lyrics { synced: LyricLine[] | null; plain: string | null; instrumental: boolean }

interface Found { syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean; duration?: number }
interface Row { found: number; synced: string | null; plain: string | null; instrumental: number; looked_at: number }

// "[01:02.34] words" → lines in time order. A line can carry more than one time.
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const times = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (times.length === 0) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const t of times) lines.push({ at: Math.round((Number(t[1]) * 60 + Number(t[2])) * 1000), text });
  }
  return lines.sort((a, b) => a.at - b.at);
}

function shape(row: { synced: string | null; plain: string | null; instrumental: number }): Lyrics {
  const synced = row.synced ? parseLrc(row.synced) : null;
  return { synced: synced && synced.length > 0 ? synced : null, plain: row.plain, instrumental: row.instrumental === 1 };
}

async function ask(song: Song): Promise<Found | null> {
  const exact = new URLSearchParams({ track_name: song.title, artist_name: song.artist });
  if (song.album) exact.set("album_name", song.album);
  if (song.durationS) exact.set("duration", String(song.durationS));
  try {
    const r = await request(`${BASE}/get?${exact}`, "LRCLIB", { headers: HEADERS, timeout: 10_000 });
    return (await r.json()) as Found;
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
  }
  // No exact match: search, and take the closest in length (within a few seconds), synced first.
  const q = new URLSearchParams({ track_name: song.title, artist_name: song.artist });
  const r = await request(`${BASE}/search?${q}`, "LRCLIB", { headers: HEADERS, timeout: 10_000 });
  const list = ((await r.json()) as Found[]).filter((f) => f.syncedLyrics || f.plainLyrics || f.instrumental);
  const near = (f: Found) => (song.durationS && f.duration ? Math.abs(f.duration - song.durationS) : 0);
  const close = list.filter((f) => near(f) <= 4).sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) || near(a) - near(b));
  return close[0] ?? null;
}

export async function lyricsFor(key: string, song: Song): Promise<Lyrics | null> {
  const kept = get<Row>("SELECT * FROM lyrics WHERE key = ?", key);
  if (kept && (kept.found === 1 || now() - kept.looked_at < RETRY_MS)) return kept.found === 1 ? shape(kept) : null;
  let found: Found | null;
  try {
    found = await ask(song);
  } catch (e) {
    // LRCLIB is down or slow: say nothing this time, and don't remember it as a miss.
    log.warn(`Lyrics for ${song.artist} - ${song.title}: ${(e as Error).message}`);
    return kept?.found === 1 ? shape(kept) : null;
  }
  const row = { synced: found?.syncedLyrics ?? null, plain: found?.plainLyrics ?? null, instrumental: found?.instrumental ? 1 : 0 };
  const ok = !!(row.synced || row.plain || row.instrumental);
  run(
    `INSERT INTO lyrics (key, found, synced, plain, instrumental, looked_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET found = excluded.found, synced = excluded.synced, plain = excluded.plain,
       instrumental = excluded.instrumental, looked_at = excluded.looked_at`,
    key, ok ? 1 : 0, row.synced, row.plain, row.instrumental, now(),
  );
  return ok ? shape(row) : null;
}

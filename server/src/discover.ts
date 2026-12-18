// Discover: music you don't have yet, picked from what you star and play. Seeds are your
// artists, ranked by stars, recent plays and imported listening history (the last year
// counting most, all of it a little). Songs and artists you mostly skip are left out. With
// history imported, three more sections come from it (memories.ts): your favourites from
// elsewhere, forgotten favourites, and what you play at this time of the week. Each section is
// worked out once a day (or when your stars change) and kept in memory; the time-of-week one
// whenever that part of the week changes.
import * as deezer from "./catalog/deezer.ts";
import { all, get, matchKey, run } from "./db.ts";
import { log, message } from "./log.ts";
import { favourites, forgotten, moment, momentNow, skips } from "./memories.ts";
import { art, inTurn } from "./stats.ts";

export const SECTIONS = ["new", "picks", "favourites", "moment", "forgotten", "similar", "charts"] as const;
export type SectionId = typeof SECTIONS[number];
export interface LayoutItem { id: SectionId; on: boolean }

// Which sections show, in which order. Saved for the account, so every device agrees.
export function layout(): LayoutItem[] {
  let saved: unknown = [];
  try { saved = JSON.parse(get<{ value: string }>("SELECT value FROM settings WHERE key = 'discover'")?.value ?? "[]"); } catch { /* use the default */ }
  const known = (Array.isArray(saved) ? saved : [])
    .filter((x): x is LayoutItem => x && SECTIONS.includes(x.id) && typeof x.on === "boolean")
    .filter((x, i, list) => list.findIndex((y) => y.id === x.id) === i);
  return [...known, ...SECTIONS.filter((id) => !known.some((x) => x.id === id)).map((id) => ({ id, on: true }))];
}

export function saveLayout(value: unknown): LayoutItem[] {
  if (!Array.isArray(value)) throw new Error("Expected a list of sections");
  const clean = value
    .filter((x) => x && SECTIONS.includes(x.id) && typeof x.on === "boolean")
    .map((x) => ({ id: x.id as SectionId, on: Boolean(x.on) }));
  run("INSERT INTO settings (key, value) VALUES ('discover', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(clean));
  return layout();
}

interface Seed { id: string; name: string; score: number }

// Your artists, best first. Ranks rather than raw counts, so ten years of Spotify history
// doesn't drown out what you starred this week.
async function seeds(): Promise<Seed[]> {
  const scores = new Map<string, Seed>();
  const add = (rows: Array<{ id: string; name: string }>, weight: number) =>
    rows.forEach((r, rank) => {
      const seed = scores.get(r.id) ?? { id: r.id, name: r.name, score: 0 };
      seed.score += weight * Math.max(1, 20 - rank);
      scores.set(r.id, seed);
    });
  add(all<{ id: string; name: string }>(
    `SELECT a.artist_id AS id, a.artist_name AS name FROM stars s JOIN tracks t ON t.id = s.track_id
     JOIN albums a ON a.id = t.album_id WHERE s.removed_at IS NULL AND a.artist_id IS NOT NULL
     GROUP BY a.artist_id ORDER BY COUNT(*) DESC, MAX(s.starred_at) DESC LIMIT 20`), 3);
  add(all<{ id: string; name: string }>(
    `SELECT a.artist_id AS id, a.artist_name AS name FROM plays p JOIN tracks t ON t.id = p.track_id
     JOIN albums a ON a.id = t.album_id WHERE p.played_at > ? AND a.artist_id IS NOT NULL
     GROUP BY a.artist_id ORDER BY COUNT(*) DESC LIMIT 20`, Date.now() - 90 * 86400_000), 2);
  // History has names only; the Stats page has usually looked these up already. The last
  // year counts double; all of it counts too, so old loves still bring new music.
  const { artists: skipped } = skips();
  const fromHistory = async (since: number, limit: number, weight: number) => {
    const heard = all<{ artist: string }>(
      `SELECT artist FROM listens WHERE played_at > ? AND source != 'lodestar' AND skipped = 0
       GROUP BY lower(artist) ORDER BY COUNT(*) DESC LIMIT ?`, since, limit).filter((h) => !skipped.has(h.artist.toLowerCase()));
    const found = await inTurn(heard, async (h) => {
      const hit = await art("artist", h.artist).catch(() => null);
      return hit?.id ? { id: hit.id, name: h.artist } : null;
    }, 3);
    add(found.filter((x): x is { id: string; name: string } => Boolean(x)), weight);
  };
  await fromHistory(Date.now() - 365 * 86400_000, 12, 2);
  await fromHistory(0, 15, 1);
  for (const id of [...scores.keys()]) if (skipped.has(scores.get(id)!.name.toLowerCase())) scores.delete(id);
  return [...scores.values()].sort((a, b) => b.score - a.score);
}

// A shuffle that stays the same all day, so the page doesn't reshuffle on every visit.
function dailyRandom(day: string) {
  let h = 2166136261;
  for (const ch of day) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };
}
const shuffle = <T>(list: T[], random: () => number) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
};
const fold = (s: string) => s.toLowerCase().replace(/\s*[([].*$/, "").replace(/[^a-z0-9]+/g, "");

async function newReleases(list: Seed[]) {
  const since = new Date(Date.now() - 180 * 86400_000).toISOString().slice(0, 10);
  const found = await inTurn(list.slice(0, 15), async (s) =>
    (await deezer.releasesSince(s.id, since).catch(() => [])).map((r) => ({ ...r, artist: s.name, artistId: s.id })), 4);
  const whole = new Set(all<{ id: string }>(
    `SELECT a.id FROM albums a WHERE a.track_count > 0 AND a.track_count = (SELECT COUNT(*) FROM stars s JOIN tracks t ON t.id = s.track_id
     WHERE t.album_id = a.id AND s.removed_at IS NULL)`).map((r) => r.id));
  const seen = new Set<string>();
  const perArtist = new Map<string, number>();
  // Two at most from any one artist, so a busy release year doesn't fill the row.
  return found.flat()
    .sort((a, b) => b.released.localeCompare(a.released))
    .filter((r) => {
      const key = `${r.artistId}|${fold(r.title)}`;
      if (whole.has(r.id) || seen.has(key) || (perArtist.get(r.artistId) ?? 0) >= 2) return false;
      seen.add(key);
      perArtist.set(r.artistId, (perArtist.get(r.artistId) ?? 0) + 1);
      return true;
    })
    .slice(0, 12);
}

async function picks(list: Seed[], starred: Set<string>, yours: Set<string>, random: () => number) {
  const top = list.slice(0, 6);
  const mixes = (await inTurn(top, (s) => deezer.artistRadio(s.id).catch(() => []), 3)).map((m) => shuffle(m, random));
  const perArtist = new Map<string, number>();
  // The same song on another release (single, deluxe) counts as one you have.
  const seen = new Set(all<{ artist: string; title: string }>(
    `SELECT a.artist_id AS artist, t.title FROM stars s JOIN tracks t ON t.id = s.track_id JOIN albums a ON a.id = t.album_id
     WHERE s.removed_at IS NULL`).map((r) => `${r.artist}|${fold(r.title)}`));
  const { songs: skippedSongs } = skips();
  for (const t of mixes.flat()) if (skippedSongs.has(matchKey(t.artist, t.title))) seen.add(`${t.artistId}|${fold(t.title)}`);
  const out: Array<Awaited<ReturnType<typeof deezer.artistRadio>>[number] & { because: string }> = [];
  // Take from each mix in turn, so no one artist's circle fills the list. Artists you
  // already have get one song; new names get up to two.
  for (let round = 0; round < 40 && out.length < 16; round++) {
    mixes.forEach((mix, i) => {
      const t = mix[round];
      if (!t || out.length >= 16) return;
      const key = `${t.artistId}|${fold(t.title)}`;
      const cap = yours.has(t.artistId) ? 1 : 2;
      if (starred.has(t.id) || seen.has(key) || (perArtist.get(t.artistId) ?? 0) >= cap) return;
      seen.add(key);
      perArtist.set(t.artistId, (perArtist.get(t.artistId) ?? 0) + 1);
      out.push({ ...t, because: top[i]!.name });
    });
  }
  return out;
}

async function similar(list: Seed[], yours: Set<string>) {
  const top = list.slice(0, 8);
  const related = await inTurn(top, (s) => deezer.relatedArtists(s.id, 8).catch(() => []), 4);
  const seen = new Set(list.map((s) => s.id));
  const out: Array<{ id: string; name: string; picture: string | null; because: string }> = [];
  for (let round = 0; round < 8 && out.length < 12; round++) {
    related.forEach((group, i) => {
      const a = group[round];
      if (!a || out.length >= 12 || seen.has(a.id) || yours.has(a.id)) return;
      seen.add(a.id);
      out.push({ ...a, because: top[i]!.name });
    });
  }
  return out;
}

type Section = { id: SectionId; items: unknown[]; title?: string; slot?: string };
let cache: { key: string; sections: Map<SectionId, Section> } | null = null;
// Sections from listening history need some history from elsewhere, or none to speak of.
const HISTORY: SectionId[] = ["favourites", "moment", "forgotten"];
let running: Promise<unknown> | null = null;

// The time zone the last visit gave, for work started without one (Home's warm-up).
let lastZone: string | undefined;

export async function discover(tz?: string) {
  if (tz) lastZone = tz; else tz = lastZone;
  const day = new Date().toISOString().slice(0, 10);
  const starred = new Set(all<{ track_id: string }>("SELECT track_id FROM stars WHERE removed_at IS NULL").map((r) => r.track_id));
  const key = `${day}|${starred.size}`;
  if (cache?.key !== key) cache = { key, sections: new Map() };
  // A new part of the week (morning to afternoon, say) brings a new time-of-week section.
  if (cache.sections.get("moment")?.slot !== momentNow(tz).id) cache.sections.delete("moment");
  const hasHistory = Boolean(get("SELECT 1 FROM listens WHERE source != 'lodestar' LIMIT 1"));
  const wanted = layout().filter((x) => x.on && (hasHistory || !HISTORY.includes(x.id))).map((x) => x.id);
  const missing = wanted.filter((id) => !cache!.sections.has(id));

  if (missing.length) {
    // One build at a time; a second visit meanwhile waits for the same answer.
    while (running) await running.catch(() => {});
    const still = wanted.filter((id) => !cache!.sections.has(id));
    if (still.length) {
      const build = (async () => {
        const list = still.some((id) => id !== "charts" && !HISTORY.includes(id)) ? await seeds() : [];
        const yours = new Set(all<{ id: string }>(
          `SELECT DISTINCT a.artist_id AS id FROM stars s JOIN tracks t ON t.id = s.track_id JOIN albums a ON a.id = t.album_id
           WHERE s.removed_at IS NULL AND a.artist_id IS NOT NULL`).map((r) => r.id));
        const random = dailyRandom(day);
        const make: Record<SectionId, () => Promise<Omit<Section, "id">>> = {
          new: async () => ({ items: await newReleases(list) }),
          picks: async () => ({ items: await picks(list, starred, yours, random) }),
          favourites: async () => ({ items: await favourites() }),
          moment: async () => moment(tz, random),
          forgotten: async () => ({ items: await forgotten(random) }),
          similar: async () => ({ items: await similar(list, yours) }),
          charts: async () => ({ items: (await deezer.chartAlbums(20)).slice(0, 10) }),
        };
        for (const id of still) {
          try { cache!.sections.set(id, { id, ...await make[id]() }); }
          catch (e) { log.warn(`Discover ${id}: ${message(e)}`); }
        }
      })();
      running = build;
      try { await build; } finally { running = null; }
    }
  }
  return {
    day,
    sections: wanted.map((id) => cache!.sections.get(id) ?? { id, items: [] }),
  };
}

// For the Home page's spotlight: today's new releases if Discover has worked them out already.
// It never waits on the catalogue; a cold day starts the work so a later visit has them.
export interface NewRelease { id: string; title: string; type: string | null; cover: string | null; released: string; artist: string; artistId: string }
let warmedAt = 0;
export function cachedNewReleases(): NewRelease[] | null {
  const day = new Date().toISOString().slice(0, 10);
  const items = cache?.key.startsWith(`${day}|`) ? cache.sections.get("new")?.items : undefined;
  if (items) return items as NewRelease[];
  if (layout().find((x) => x.id === "new")?.on && Date.now() - warmedAt > 15 * 60_000) {
    warmedAt = Date.now();
    void discover().catch((e) => log.warn(`Discover (for Home): ${message(e)}`));
  }
  return null;
}

// Keep the music going: when what you queued runs out, the apps ask here for more of your own
// songs (ones with a file, so they play in full) that suit what was just playing. Songs by the
// same artists come first, then artists Deezer says are close to them, with songs you've played
// a lot (here or in imported history) nudged up and songs you usually skip left out. Anything
// played in the last few hours, or already queued, is left out so it doesn't repeat itself.
import * as deezer from "./catalog/deezer.ts";
import { all, matchKey, now } from "./db.ts";
import { skips } from "./memories.ts";

type Row = { id: string; title: string; artist_name: string; artist_id: string | null };

// Deezer's related artists, kept a day, so each song change doesn't ask again.
const related = new Map<string, { at: number; ids: string[] }>();
async function relatedTo(artistId: string): Promise<string[]> {
  const hit = related.get(artistId);
  if (hit && now() - hit.at < 86400_000) return hit.ids;
  const ids = (await deezer.relatedArtists(artistId, 20).catch(() => [])).map((a) => a.id);
  related.set(artistId, { at: now(), ids });
  return ids;
}

// seeds: the songs just played, most recent first. leaveOut: songs already queued.
export async function radio(seeds: string[], leaveOut: string[], want = 20): Promise<string[]> {
  const mine = all<Row>(
    `SELECT t.id, t.title, t.artist_name, a.artist_id FROM stars s JOIN tracks t ON t.id = s.track_id
     JOIN albums a ON a.id = t.album_id JOIN files f ON f.track_id = t.id WHERE s.removed_at IS NULL`);
  if (mine.length === 0) return [];
  const byId = new Map(mine.map((r) => [r.id, r]));
  const seedRows = seeds.map((id) => byId.get(id)).filter((r): r is Row => Boolean(r));

  // The artists just played, the most recent counting most.
  const artistWeight = new Map<string, number>();
  seedRows.forEach((r, i) => {
    if (r.artist_id) artistWeight.set(r.artist_id, Math.max(artistWeight.get(r.artist_id) ?? 0, 3 - i * 0.3));
  });
  const close = new Map<string, number>();
  const top = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  for (const [artist, weight] of top) {
    (await relatedTo(artist)).forEach((id, rank) => {
      const score = (weight / 3) * (2 - rank * 0.05);
      if (!artistWeight.has(id)) close.set(id, Math.max(close.get(id) ?? 0, score));
    });
  }

  const listens = new Map(all<{ match_key: string; n: number }>(
    "SELECT match_key, COUNT(*) AS n FROM listens WHERE skipped = 0 GROUP BY match_key").map((r) => [r.match_key, r.n]));
  const recent = new Set(all<{ track_id: string }>("SELECT DISTINCT track_id FROM plays WHERE played_at > ?", now() - 3 * 3600_000).map((r) => r.track_id));
  const skipped = skips();
  const out = new Set([...seeds, ...leaveOut]);

  const scored = mine
    .filter((r) => !out.has(r.id) && !recent.has(r.id) && !skipped.songs.has(matchKey(r.artist_name, r.title)) && !skipped.artists.has(r.artist_name.toLowerCase()))
    .map((r) => {
      const artist = r.artist_id ?? "";
      const base = artistWeight.get(artist) ?? close.get(artist) ?? 0;
      return { r, artist, score: base + 0.4 * Math.log1p(listens.get(matchKey(r.artist_name, r.title)) ?? 0) + Math.random() * 1.5 };
    })
    .sort((a, b) => b.score - a.score);

  // No more than three from one artist, and not two in a row where that can be helped.
  const perArtist = new Map<string, number>();
  const picked: typeof scored = [];
  for (const s of scored) {
    if (picked.length >= want * 2) break;
    if ((perArtist.get(s.artist) ?? 0) >= 3) continue;
    perArtist.set(s.artist, (perArtist.get(s.artist) ?? 0) + 1);
    picked.push(s);
  }
  const ordered: typeof scored = [];
  const left = [...picked];
  while (left.length && ordered.length < want) {
    const last = ordered.at(-1)?.artist;
    const i = left.findIndex((s) => s.artist !== last);
    ordered.push(left.splice(i < 0 ? 0 : i, 1)[0]!);
  }
  return ordered.map((s) => s.r.id);
}

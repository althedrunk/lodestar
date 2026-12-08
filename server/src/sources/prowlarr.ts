// Finds releases of an album on your indexers through Prowlarr, best first.
import { prowlarr } from "../connections.ts";
import type { AlbumRow } from "../db.ts";
import { requestJson } from "../http.ts";
import { cleanTitle, editionPenalty, formatRank, guessFormat, isVarious, norm, releaseMatches } from "./matching.ts";

const MAX_RELEASE_BYTES = 4 * 1024 ** 3;

interface ProwlarrResult {
  guid?: string; title: string; size: number; downloadUrl?: string; indexer?: string;
  grabs?: number; categories?: Array<{ id: number }>;
}

export interface Candidate {
  guid: string;
  release: string;
  url: string;
  indexer: string | null;
  size: number;
  format: string | null;
  bitrate: number | null;
  hires: boolean;
  penalty: number;
  grabs: number;
}

async function prowlarrSearch(query: string): Promise<ProwlarrResult[]> {
  const params = new URLSearchParams({ query, type: "search", limit: "100" });
  params.append("categories", "3000");
  return requestJson<ProwlarrResult[]>(`${prowlarr().url}/api/v1/search?${params}`, "Prowlarr", {
    headers: { "X-Api-Key": prowlarr().key },
    timeout: 90_000,
  });
}

export async function findReleases(album: AlbumRow): Promise<Candidate[]> {
  const title = cleanTitle(album.title);
  const artist = album.artist_name;
  const seconds = album.duration_s || null;
  // "Various Artists" isn't in compilation and soundtrack release names, so those are
  // searched by title alone (matching still checks the title).
  const queries = isVarious(artist)
    ? [...new Set([title, norm(title), `${norm(title)} soundtrack`])]
    : [...new Set([`${artist} ${title}`, `${norm(artist)} ${norm(title)}`])];
  const seen = new Set<string>();
  const found: Candidate[] = [];
  for (const query of queries) {
    for (const r of await prowlarrSearch(query)) {
      const guid = r.guid || r.downloadUrl;
      if (!r.downloadUrl || !guid || seen.has(guid)) continue;
      seen.add(guid);
      if (!releaseMatches(r.title, artist, title)) continue;
      if (/discograph|\bbox ?set\b|\bcollection\b/i.test(r.title)) continue;
      if (r.size > MAX_RELEASE_BYTES) continue;
      const guess = guessFormat(r.title, r.size, seconds, (r.categories ?? []).map((c) => c.id));
      found.push({
        guid: guid.slice(0, 500), release: r.title, url: r.downloadUrl, indexer: r.indexer ?? null,
        size: r.size, format: guess.format, bitrate: guess.bitrate, hires: Boolean(guess.hires),
        penalty: editionPenalty(r.title, title, r.size, guess.format, seconds), grabs: r.grabs ?? 0,
      });
    }
    if (found.length >= 5) break;
  }
  found.sort((x, y) => x.penalty - y.penalty || formatRank(x) - formatRank(y) || y.grabs - x.grabs);
  return found.slice(0, 25);
}

// Groups your starred songs for the sidebar and library: a whole album shows as the album.
import type { Track } from "./api.ts";

export interface AlbumGroup { kind: "album"; id: string; title: string; artist: string; artistId: string | null; cover: string | null; tracks: Track[]; latest: number; whole: boolean }
export interface SongItem { kind: "track"; track: Track; latest: number }
export interface ArtistGroup { id: string | null; name: string; cover: string | null; count: number; latest: number }

export function albumGroups(tracks: Track[]): AlbumGroup[] {
  const groups = new Map<string, AlbumGroup>();
  for (const t of tracks) {
    if (!t.starred) continue;
    const g = groups.get(t.albumId) ?? {
      kind: "album" as const, id: t.albumId, title: t.album ?? "", artist: t.artist, artistId: t.artistId, cover: t.cover, tracks: [], latest: 0, whole: false,
    };
    g.tracks.push(t);
    g.latest = Math.max(g.latest, t.starredAt ?? 0);
    groups.set(t.albumId, g);
  }
  for (const g of groups.values()) {
    const total = g.tracks[0]?.albumTrackCount ?? 0;
    g.whole = total > 2 && g.tracks.length >= total;
    g.tracks.sort((a, b) => a.disc - b.disc || a.number - b.number);
  }
  return [...groups.values()].sort((a, b) => b.latest - a.latest);
}

export function mixedItems(tracks: Track[]): Array<AlbumGroup | SongItem> {
  const items: Array<AlbumGroup | SongItem> = [];
  for (const g of albumGroups(tracks)) {
    if (g.whole) items.push(g);
    else for (const t of g.tracks) items.push({ kind: "track", track: t, latest: t.starredAt ?? 0 });
  }
  return items.sort((a, b) => b.latest - a.latest);
}

export function artistGroups(tracks: Track[]): ArtistGroup[] {
  const groups = new Map<string, ArtistGroup>();
  for (const t of tracks) {
    if (!t.starred) continue;
    const key = t.artistId ?? t.artist;
    const g = groups.get(key) ?? { id: t.artistId, name: t.artist, cover: t.cover, count: 0, latest: 0 };
    g.count += 1;
    g.latest = Math.max(g.latest, t.starredAt ?? 0);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Searching your stars: every word has to appear in the song, artist or album name, ignoring
// case and accents, so "beyonce halo" finds "Halo" by Beyoncé.
const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const searchWords = (query: string) => plain(query).split(/\s+/).filter(Boolean);
export function matches(t: Track, words: string[]) {
  const hay = plain(`${t.title} ${t.artist} ${t.album ?? ""}`);
  return words.every((w) => hay.includes(w));
}

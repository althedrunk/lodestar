// The catalogue: Deezer's public API (no account or key). It ranks results by popularity,
// so "karma police" finds Radiohead's song first, and gives track lists with durations,
// disc/track numbers and ISRCs. Anything you open or star is cached in the database.
import { all, get, now, run, transaction, type AlbumRow, type TrackRow } from "../db.ts";
import { requestJson } from "../http.ts";

const API = "https://api.deezer.com";
const ALBUM_TTL_MS = 30 * 24 * 3600 * 1000;

interface DzArtist { id: number; name: string; picture_medium?: string }
interface DzAlbumRef { id: number; title: string; cover_medium?: string; cover_xl?: string; record_type?: string }
interface DzTrack {
  id: number; title: string; duration: number; rank?: number; isrc?: string;
  track_position?: number; disk_number?: number; artist: DzArtist; album?: DzAlbumRef;
}
interface DzAlbum extends DzAlbumRef {
  artist: DzArtist; release_date?: string; nb_tracks?: number; duration?: number; upc?: string;
  tracks?: { data: DzTrack[] };
}
interface DzList<T> { data: T[]; error?: { message: string } }

async function dz<T>(route: string): Promise<T> {
  const body = await requestJson<T & { error?: { message?: string } }>(`${API}${route}`, "Deezer", { timeout: 20_000 });
  if (body && typeof body === "object" && "error" in body && body.error)
    throw new Error(`Deezer: ${body.error.message || "error"}`);
  return body;
}

export const dzId = (id: string | number) => `dz:${String(id).replace(/^dz:/, "")}`;
const raw = (id: string) => id.replace(/^dz:/, "");

export async function search(q: string, limit = 10) {
  const query = encodeURIComponent(q);
  const [tracks, albums, artists] = await Promise.all([
    dz<DzList<DzTrack>>(`/search/track?q=${query}&limit=${limit}`),
    dz<DzList<DzAlbum>>(`/search/album?q=${query}&limit=${limit}`),
    dz<DzList<DzArtist>>(`/search/artist?q=${query}&limit=${Math.min(limit, 5)}`),
  ]);
  return {
    tracks: tracks.data.map((t) => ({
      id: dzId(t.id), title: t.title, artist: t.artist.name, durationS: t.duration,
      album: t.album ? { id: dzId(t.album.id), title: t.album.title, cover: t.album.cover_medium ?? null } : null,
    })),
    albums: albums.data.map((a) => ({
      id: dzId(a.id), title: a.title, artist: a.artist.name, type: a.record_type ?? null,
      cover: a.cover_medium ?? null, trackCount: a.nb_tracks ?? null,
    })),
    artists: artists.data.map((a) => ({ id: dzId(a.id), name: a.name, picture: a.picture_medium ?? null })),
  };
}

// Fetches an album with its full track list into the database (or uses the cached copy).
export async function loadAlbum(albumId: string): Promise<AlbumRow> {
  const id = dzId(albumId);
  const cached = get<AlbumRow>("SELECT * FROM albums WHERE id = ?", id);
  if (cached && now() - cached.fetched_at < ALBUM_TTL_MS) return cached;

  const album = await dz<DzAlbum>(`/album/${raw(id)}`);
  const list = await dz<DzList<DzTrack>>(`/album/${raw(id)}/tracks?limit=500`);
  // The album endpoint has ISRCs; the tracks endpoint has disc and track numbers.
  const isrc = new Map((album.tracks?.data ?? []).map((t) => [t.id, t.isrc ?? null]));
  const discs = new Map<number, number>();

  transaction(() => {
    run(
      `INSERT INTO albums (id, artist_id, artist_name, title, record_type, year, cover, track_count, duration_s, upc, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET artist_id = excluded.artist_id, artist_name = excluded.artist_name,
         title = excluded.title, record_type = excluded.record_type, year = excluded.year, cover = excluded.cover,
         track_count = excluded.track_count, duration_s = excluded.duration_s, upc = excluded.upc,
         fetched_at = excluded.fetched_at`,
      id, dzId(album.artist.id), album.artist.name, album.title, album.record_type ?? null,
      Number(album.release_date?.slice(0, 4)) || null, album.cover_xl ?? album.cover_medium ?? null,
      album.nb_tracks ?? list.data.length, album.duration ?? null, album.upc ?? null, now(),
    );
    for (const t of list.data) {
      const disc = t.disk_number || 1;
      const number = t.track_position || (discs.get(disc) ?? 0) + 1;
      discs.set(disc, number);
      run(
        `INSERT INTO tracks (id, album_id, artist_name, title, disc, number, duration_s, isrc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET album_id = excluded.album_id, artist_name = excluded.artist_name,
           title = excluded.title, disc = excluded.disc, number = excluded.number,
           duration_s = excluded.duration_s, isrc = COALESCE(excluded.isrc, tracks.isrc)`,
        dzId(t.id), id, t.artist.name, t.title, disc, number, t.duration || null, isrc.get(t.id) ?? t.isrc ?? null,
      );
    }
  });
  return get<AlbumRow>("SELECT * FROM albums WHERE id = ?", id)!;
}

// A song's album, so starring a song from search loads the album it belongs to.
export async function loadTrack(trackId: string): Promise<TrackRow> {
  const id = dzId(trackId);
  const cached = get<TrackRow>("SELECT * FROM tracks WHERE id = ?", id);
  if (cached) return cached;
  const track = await dz<DzTrack>(`/track/${raw(id)}`);
  if (!track.album) throw new Error("Deezer has no album for that song");
  await loadAlbum(dzId(track.album.id));
  const loaded = get<TrackRow>("SELECT * FROM tracks WHERE id = ?", id);
  if (!loaded) throw new Error("That song isn't on its album's track list");
  return loaded;
}

// Other albums with the exact same recording of a song (the same ISRC), such as a soundtrack
// or compilation carrying a single. Full albums first, then compilations, EPs and singles.
// Each is loaded into the database like any album you open.
export async function sameRecordingElsewhere(track: TrackRow, limit = 3): Promise<AlbumRow[]> {
  let isrc = track.isrc;
  if (!isrc) {
    isrc = (await dz<DzTrack>(`/track/${raw(track.id)}`).catch(() => null))?.isrc ?? null;
    if (isrc) run("UPDATE tracks SET isrc = ? WHERE id = ?", isrc, track.id);
  }
  if (!isrc) return [];
  // The bare song name: "Atlas (From “The Hunger Games…” Soundtrack)" is searched as "Atlas".
  const bare = track.title.replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/\s+-\s+.*$/, "").trim() || track.title;
  // A plain search: Deezer's artist:"" track:"" form finds nothing these days. Covers and
  // karaoke versions turn up too, but never share the ISRC.
  const q = encodeURIComponent(`${track.artist_name} ${bare}`);
  const found = await dz<DzList<DzTrack>>(`/search/track?q=${q}&limit=40`).catch(() => ({ data: [] as DzTrack[] }));
  const albumIds: string[] = [];
  let checked = 0;
  for (const t of found.data) {
    if (!t.album || dzId(t.album.id) === track.album_id || albumIds.includes(dzId(t.album.id))) continue;
    if (track.duration_s && Math.abs(t.duration - track.duration_s) > 3) continue;
    // Search results don't carry the ISRC: check each likely one, a few at most.
    if (++checked > 12) break;
    const full = await dz<DzTrack>(`/track/${t.id}`).catch(() => null);
    if (full?.isrc === isrc) albumIds.push(dzId(t.album.id));
  }
  const albums: AlbumRow[] = [];
  for (const id of albumIds) {
    const album = await loadAlbum(id).catch(() => null);
    if (album) albums.push(album);
  }
  const rank = (type: string | null) => ({ album: 0, compile: 1, ep: 2, single: 3 } as Record<string, number>)[type ?? ""] ?? 1;
  albums.sort((a, b) => rank(a.record_type) - rank(b.record_type) || (b.track_count ?? 0) - (a.track_count ?? 0));
  return albums.slice(0, limit);
}

export function albumTracks(albumId: string): TrackRow[] {
  return all<TrackRow>("SELECT * FROM tracks WHERE album_id = ? ORDER BY disc, number", dzId(albumId));
}

export async function artist(artistId: string) {
  const id = raw(artistId);
  const [info, albums, top] = await Promise.all([
    dz<DzArtist>(`/artist/${id}`),
    dz<DzList<DzAlbum>>(`/artist/${id}/albums?limit=100`),
    dz<DzList<DzTrack>>(`/artist/${id}/top?limit=10`),
  ]);
  return {
    id: dzId(info.id), name: info.name, picture: info.picture_medium ?? null,
    top: top.data.map((t) => ({ id: dzId(t.id), title: t.title, durationS: t.duration, album: t.album ? { id: dzId(t.album.id), title: t.album.title } : null })),
    albums: albums.data.map((a) => ({ id: dzId(a.id), title: a.title, type: a.record_type ?? null, year: Number(a.release_date?.slice(0, 4)) || null, cover: a.cover_medium ?? null })),
  };
}

// The best catalogue match for a name from listening history, for its picture and a link.
// Picks an exact name match over Deezer's most popular result when there is one.
export async function findPicture(kind: "artist" | "album" | "track", artist: string, title?: string):
  Promise<{ id: string; picture: string | null; albumId?: string } | null> {
  const simple = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (kind === "artist") {
    const found = await dz<DzList<DzArtist>>(`/search/artist?q=${encodeURIComponent(artist)}&limit=5`);
    const best = found.data.find((a) => simple(a.name) === simple(artist)) ?? found.data[0];
    return best ? { id: dzId(best.id), picture: best.picture_medium ?? null } : null;
  }
  // The strict search first; names with unusual spelling often only turn up in a plain one.
  const field = kind === "album" ? "album" : "track";
  const queries = [`artist:"${artist}" ${field}:"${title ?? ""}"`, `${artist} ${title ?? ""}`].map(encodeURIComponent);
  const sameArtist = (name: string) => simple(name) === simple(artist);
  if (kind === "album") {
    for (const q of queries) {
      const found = await dz<DzList<DzAlbum>>(`/search/album?q=${q}&limit=10`);
      const best = found.data.find((a) => simple(a.title) === simple(title ?? "") && sameArtist(a.artist.name))
        ?? found.data.find((a) => sameArtist(a.artist.name));
      if (best) return { id: dzId(best.id), picture: best.cover_medium ?? null };
    }
    return null;
  }
  const best = await matchTrack(artist, title ?? "", false);
  return best ? { id: dzId(best.id), picture: best.album?.cover_medium ?? null, albumId: best.album ? dzId(best.album.id) : undefined } : null;
}

const simple = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// The catalogue's song for an artist and title from listening history. With exact, only the
// same title by the same artist will do (a song to play or star); without, any song by them
// (a picture for Stats).
async function matchTrack(artist: string, title: string, exact: boolean): Promise<DzTrack | null> {
  const queries = [`artist:"${artist}" track:"${title}"`, `${artist} ${title}`].map(encodeURIComponent);
  const sameArtist = (name: string) => simple(name) === simple(artist);
  let found: DzList<DzTrack> = { data: [] };
  for (const q of queries) {
    found = await dz<DzList<DzTrack>>(`/search/track?q=${q}&limit=10`);
    if (found.data.some((t) => sameArtist(t.artist.name))) break;
  }
  // "Song (2011 Remaster)" is the same song as "Song".
  const bare = (s: string) => simple(s.replace(/\s*[([].*?[)\]]/g, "").replace(/\s+-\s+.*$/, ""));
  return found.data.find((t) => simple(t.title) === simple(title) && sameArtist(t.artist.name))
    ?? found.data.find((t) => bare(t.title) === bare(title) && sameArtist(t.artist.name))
    ?? (exact ? null : found.data.find((t) => sameArtist(t.artist.name)) ?? null);
}

// A song from listening history as one you can play (a preview) or star.
export async function findSong(artist: string, title: string) {
  const t = await matchTrack(artist, title, true);
  return t ? looseTrack(t) : null;
}

// ---- Discover ----
interface DzRelease extends DzAlbum { release_date?: string }
interface DzRadioTrack extends DzTrack { preview?: string; album?: DzAlbumRef & { cover_medium?: string } }

const looseTrack = (t: DzRadioTrack) => ({
  id: dzId(t.id), title: t.title, artist: t.artist.name, artistId: dzId(t.artist.id), durationS: t.duration,
  album: t.album ? { id: dzId(t.album.id), title: t.album.title, cover: t.album.cover_medium ?? null } : null,
});

export async function relatedArtists(artistId: string, limit = 10) {
  const list = await dz<DzList<DzArtist>>(`/artist/${raw(artistId)}/related?limit=${limit}`);
  return list.data.map((a) => ({ id: dzId(a.id), name: a.name, picture: a.picture_medium ?? null }));
}

// Deezer's mix for an artist: their songs and songs from their circle.
export async function artistRadio(artistId: string, limit = 40) {
  const list = await dz<DzList<DzRadioTrack>>(`/artist/${raw(artistId)}/radio?limit=${limit}`);
  return list.data.filter((t) => t.preview).map(looseTrack);
}

export async function releasesSince(artistId: string, since: string) {
  const list = await dz<DzList<DzRelease>>(`/artist/${raw(artistId)}/albums?limit=50`);
  return list.data.filter((a) => (a.release_date ?? "") >= since).map((a) => ({
    id: dzId(a.id), title: a.title, type: a.record_type ?? null, cover: a.cover_medium ?? null, released: a.release_date!,
  }));
}

export async function chartAlbums(limit = 20) {
  const list = await dz<DzList<DzAlbum>>(`/chart/0/albums?limit=${limit}`);
  return list.data.map((a, i) => ({
    position: i + 1, id: dzId(a.id), title: a.title, artist: a.artist.name, artistId: dzId(a.artist.id), cover: a.cover_medium ?? null,
  }));
}

// Where a song's 30-second preview lives, if it has one. Only Deezer's own preview servers.
export async function previewUrl(trackId: string): Promise<string | null> {
  const t = await dz<DzRadioTrack>(`/track/${raw(trackId)}`);
  if (!t.preview) return null;
  const url = new URL(t.preview);
  return url.protocol === "https:" && url.hostname.endsWith(".dzcdn.net") ? url.href : null;
}

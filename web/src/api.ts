// Talks to the Lodestar server. The browser signs in once and then carries a cookie.

export type TrackState = "ready" | "finding" | "not-found" | "removed" | null;

// An unstar's reply: when it happened, which Undo needs.
export interface Unstarred { removedAt?: number }

export interface Quality { format: string | null; bitrate: number | null; sampleRate: number | null; bitDepth: number | null }

export interface Track {
  id: string; title: string; artist: string; artistId: string | null; disc: number; number: number;
  durationS: number | null; albumId: string; album?: string; albumTrackCount: number | null; cover: string | null;
  starred: boolean; starredAt: number | null; state: TrackState; quality: Quality | null;
  gain?: number | null;   // dB to play it at for even volume
  stage?: TrackStage | null;
  check?: FlacFlag | null;
  short?: boolean;               // below the quality you chose (Your stars, Lower quality)
  upgrade?: FlacUpgrade | null;  // whether Lodestar is looking for a better copy
}

// Lyrics from LRCLIB, through the server. `synced` lines carry when they're sung, in ms.
export interface Lyrics { synced: { at: number; text: string }[] | null; plain: string | null; instrumental: boolean }

// The FLAC check (Settings, FLAC check). A song only carries one when something looks wrong.
export type FlacVerdict = "genuine" | "lossy" | "lossy-high" | "upsampled" | "unknown";
export type FlacUpgrade = "none" | "looking" | "none-found" | "kept";
export interface FlacCheck { verdict: FlacVerdict; cutoffHz: number | null; note: string }
export interface FlacFlag extends FlacCheck { upgrade: FlacUpgrade }
export interface FlacPicture { sampleRate: number; seconds: number; columns: number; rows: number; data: string }
export interface FlacSummary {
  on: boolean; action: "replace" | "mark";
  scan: { running: boolean; done: number; total: number };
  counts: { checked: number; genuine: number; flagged: number; unknown: number; unchecked: number };
  flagged: { trackId: string; title: string; artist: string; albumId: string; album: string; cover: string | null; check: FlacCheck; upgrade: FlacUpgrade }[];
}

export type StageName = "setup" | "waiting" | "paused" | "searching" | "found" | "importing" | "checking" | "retrying";
export interface TrackStage { stage: StageName; format: string | null; hires: boolean; progress: number | null }

export interface ActivityStage {
  stage: StageName; since: number; release?: string; indexer?: string | null; format?: string | null;
  hires?: boolean; size?: number | null; progress?: number | null; attempt?: number;
}
export interface Activity {
  working: { albumId: string; title: string; artist: string; cover: string | null; songs: number; tried: number;
    later: { retryAt: number; note: string | null } | null; stage: ActivityStage | null }[];
  events: { at: number; albumId: string; kind: "info" | "ok" | "warn"; text: string; title: string; artist: string; cover: string | null }[];
  importsNeedingYou: number;
}
export interface ImportSuggestion { albumId: string; title: string; artist: string; cover: string | null; year: number | null; matched: number; files: number }
export interface Import {
  id: string; name: string; status: "importing" | "checking" | "needs-you" | "adopted" | "failed" | "ignored" | "removed";
  note: string | null; at: number; suggestions: ImportSuggestion[];
  album: { id: string; title: string; artist: string; cover: string | null } | null;
  songs: ImportSong[] | null;
  reason?: Reason | null;
}
// Why something failed, in plain words, and whether the same copy could work on another go.
export interface Reason { kind: string; title: string; detail: string; again: boolean }
export interface FailedCopy { id: number; release: string; source: string | null; at: number; reason: Reason; technical: string | null; again: boolean }
export interface HealthAlbum { album: { id: string; title: string; artist: string; cover: string | null }; copies: FailedCopy[]; at: number }
export interface ImportHealth {
  stuck: (HealthAlbum & { songs: number; note: string | null; retryAt: number })[];
  trying: (HealthAlbum & { songs: number; stage: ActivityStage })[];
  sorted: (HealthAlbum & { plays: boolean })[];
  imports: Import[]; working: Import[]; added: { id: string; note: string | null }[];
  worked: number; failed: number; unfound: number;
  reasons: { kind: string; title: string; count: number }[];
}
// A file held back because it runs the same length as a starred song still waiting for one.
export interface Lookalike {
  id: number; release: string | null; at: number;
  file: { title: string; name: string; durationS: number | null; format: string | null };
  song: { id: string; title: string; number: number; disc: number; durationS: number | null };
  album: { id: string; title: string; artist: string; cover: string | null };
}
export interface ImportSong { id: string; disc: number; number: number; title: string; starred: boolean; have: boolean }
export type QualityChoice = "lossless" | "hires" | "compact";

export interface Album {
  id: string; title: string; artist: string; artistId: string | null; type: string | null;
  year: number | null; cover: string | null; trackCount: number | null; durationS: number | null;
}

export interface AlbumDetail extends Album { tracks: Track[]; waiting: { note: string | null; retryAt: number } | null }

export interface Copy {
  id: string; release: string; source: string | null; size: number | null; format: string | null; hires: boolean;
  bitrate: number | null; otherEdition: boolean; preferredKind: boolean; suggested: boolean; chosen: boolean;
  status: "in-use" | "importing" | "failed" | "blocked" | null; error: string | null;
}
export interface Copies { searchedAt: number | null; quality: QualityChoice; strict: boolean; starred: number; copies: Copy[] }
export type FallbackChoice = "next-best" | "wait";
export type DiscoverSectionId = "new" | "picks" | "favourites" | "moment" | "forgotten" | "similar" | "charts";
export interface Preferences { quality: QualityChoice; fallback: FallbackChoice; discover: Array<{ id: DiscoverSectionId; on: boolean }> }

export interface DiscoverRelease { id: string; title: string; type: string | null; cover: string | null; released: string; artist: string; artistId: string }
export interface DiscoverSong { id: string; title: string; artist: string; artistId: string; durationS: number | null; album: { id: string; title: string; cover: string | null } | null; because: string }
export interface DiscoverArtist { id: string; name: string; picture: string | null; because: string }
export interface ChartAlbum { position: number; id: string; title: string; artist: string; artistId: string; cover: string | null }
// A song from your listening history: how often you played it, when last, and whether it's
// in your stars already.
export interface HistorySong extends DiscoverSong { listens: number; lastPlayed: number; starred: boolean }
export type DiscoverSection =
  | { id: "new"; items: DiscoverRelease[] } | { id: "picks"; items: DiscoverSong[] }
  | { id: "favourites"; items: HistorySong[] } | { id: "forgotten"; items: HistorySong[] }
  | { id: "moment"; title?: string; slot?: string; items: HistorySong[] }
  | { id: "similar"; items: DiscoverArtist[] } | { id: "charts"; items: ChartAlbum[] };

export interface SearchTrack {
  id: string; title: string; artist: string; durationS: number | null; starred: boolean;
  album: { id: string; title: string; cover: string | null } | null;
}
export interface SearchAlbum { id: string; title: string; artist: string; type: string | null; cover: string | null; trackCount: number | null }
export interface SearchArtist { id: string; name: string; picture: string | null }
export interface SearchResults { tracks: SearchTrack[]; albums: SearchAlbum[]; artists: SearchArtist[] }

export interface ArtistDetail {
  id: string; name: string; picture: string | null;
  top: Array<{ id: string; title: string; durationS: number | null; album: { id: string; title: string } | null }>;
  albums: Array<{ id: string; title: string; type: string | null; year: number | null; cover: string | null }>;
  history: ArtistHistory | null;
}
// You and an artist, from your listening history.
export interface ArtistHistory {
  listens: number; minutes: number;
  first: { title: string; at: number }; last: { title: string; at: number };
  top: { title: string; listens: number };
  milestones: Array<{ n: number; title: string; at: number }>;
}
export interface Milestone { kind: "all" | "artist" | "first"; n: number; artist: string | null; title: string; at: number }

export type StarredItem = ({ kind: "album" } & Album) | ({ kind: "songs"; songs: number } & Album) | ({ kind: "track" } & Track);

export type SpotKind = "jump" | "new" | "onthisday" | "forgotten";
// One album for the Home banner, and why it's there.
export interface Spot { kind: SpotKind; kicker: string; note: string | null; album: Album }

export interface Home {
  jumpBackIn: (Album & { starred: Track[] }) | null;
  spotlights: Spot[];
  recentlyStarred: StarredItem[];
  onRepeat: Track[];
}

// A playlist made from your stars: its songs' ids, in order. The library has the songs.
export interface Playlist { id: number; name: string; createdAt: number; updatedAt: number; trackIds: string[] }

export interface User { name: string; username: string }

export interface Scrobbling {
  listenbrainz: { connected: boolean; user?: string };
  lastfm: { connected: boolean; user?: string };
  waiting: number;
}

export interface AppRelease { versionCode: number; versionName: string; size: number; at: number }

// Backups of the server's database (Settings, Backups).
export type BackupKind = "nightly" | "manual" | "before-restore" | "uploaded";
export interface Backup { name: string; kind: BackupKind; at: number; size: number; stars: number; listens: number }
export interface Backups { items: Backup[]; next: number; problem: { at: number; text: string } | null; sameDisk: boolean }

export class SignedOut extends Error {}

export type ConnectionKind = "infinidysk" | "prowlarr";
export interface SavedKey { saved: boolean; ends: string | null }
export interface Connections {
  infinidysk: { url: string; category: string; mount: string; apiKey: SavedKey; sabKey: SavedKey };
  prowlarr: { url: string; key: SavedKey };
  ready: Record<ConnectionKind, boolean>;
}
export interface ConnectionTest { ok: boolean; field?: string; problem?: string; detail?: string; warning?: string }

export type HistorySource = "spotify" | "lastfm" | "listenbrainz";
export interface HistoryImport {
  id: number; source: HistorySource; label: string; status: "reading" | "done" | "failed";
  added: number; duplicates: number; ignored: number; firstAt: number | null; lastAt: number | null; note: string | null; at: number;
}
export interface History {
  imports: HistoryImport[]; totals: Record<string, number>;
  accounts: { lastfm: { user: string | null } | null; listenbrainz: { user: string } | null };
}
export interface Stats {
  zone: string; period: string; years: number[]; firstEver: number | null;
  totals: { listens: number; minutes: number; estimated: boolean; artists: number; songs: number; albums: number };
  timeline: Array<{ key: string; listens: number; minutes: number }>;
  artists: Array<{ name: string; listens: number; minutes: number; id: string | null; picture: string | null }>;
  songs: Array<{ title: string; artist: string; listens: number; albumId: string | null; cover: string | null }>;
  albums: Array<{ title: string; artist: string; listens: number; id: string | null; cover: string | null }>;
  week: number[][];
  facts: {
    daysListened?: number; periodDays?: number; perDay?: number;
    streak?: { days: number; from: string; to: string };
    busiestDay?: { day: string; listens: number };
    topHour?: number;
    onRepeat?: { title: string; artist: string; times: number; day: string } | null;
    mostSkipped?: { title: string; artist: string; times: number } | null;
    newArtists?: number | null;
    first?: { title: string; artist: string; at: number } | null;
    milestones?: Milestone[];
  };
  sources: Record<string, number>;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (response.status === 401 && !(path === "/api/session" && init.method === "POST")) {
    window.dispatchEvent(new Event("lodestar:signed-out"));
    throw new SignedOut("Signed out");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || `Something went wrong (${response.status})`);
  return body as T;
}

// Sends a file as it is (Spotify's history zip or JSON, or a backup).
async function sendRaw<T>(path: string, file: File): Promise<T> {
  const response = await fetch(path, {
    method: "POST", credentials: "same-origin", body: file,
    headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(file.name) },
  });
  if (response.status === 401) { window.dispatchEvent(new Event("lodestar:signed-out")); throw new SignedOut("Signed out"); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || `Something went wrong (${response.status})`);
  return body as T;
}

// Catalogue ids look like "dz:12345"; keep them as they are in paths.
// Sends a file as the request body (used for NZB uploads).
async function sendFile<T>(path: string, file: File): Promise<T> {
  const response = await fetch(path, {
    method: "POST", credentials: "same-origin", body: file,
    headers: { "Content-Type": "application/x-nzb", "X-Filename": encodeURIComponent(file.name) },
  });
  if (response.status === 401) { window.dispatchEvent(new Event("lodestar:signed-out")); throw new SignedOut("Signed out"); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || `Something went wrong (${response.status})`);
  return body as T;
}

const seg = (id: string) => id.replace(/[^A-Za-z0-9:-]/g, "");

export const api = {
  setup: () => call<{ needsAccount: boolean; connected: Record<ConnectionKind, boolean>; startedAt?: number }>("/api/setup"),
  connections: () => call<Connections>("/api/connections"),
  history: () => call<History>("/api/history"),
  importSpotify: (file: File) => sendRaw<{ id: number }>("/api/history/spotify", file),
  importLastfm: (user: string, apiKey: string) => call<{ id: number }>("/api/history/lastfm", { method: "POST", body: JSON.stringify({ user, apiKey }) }),
  importListenBrainz: (user: string) => call<{ id: number }>("/api/history/listenbrainz", { method: "POST", body: JSON.stringify({ user }) }),
  removeHistoryImport: (id: number) => call<unknown>(`/api/history/${id}`, { method: "DELETE" }),
  lyrics: (t: Pick<Track, "id" | "title" | "artist" | "album" | "durationS">) =>
    call<{ lyrics: Lyrics | null }>(`/api/tracks/${seg(t.id)}/lyrics?${new URLSearchParams({
      title: t.title, artist: t.artist, ...(t.album ? { album: t.album } : {}), ...(t.durationS ? { duration: String(t.durationS) } : {}),
    })}`).then((r) => r.lyrics),
  stats: (period: string) => call<Stats>(`/api/stats?${new URLSearchParams({ period, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })}`),
  testConnection: (kind: ConnectionKind, values: Record<string, string>) =>
    call<ConnectionTest>(`/api/connections/${kind}/test`, { method: "POST", body: JSON.stringify(values) }),
  saveConnection: (kind: ConnectionKind, values: Record<string, string>) =>
    call<Connections & { saved: boolean; result: ConnectionTest }>(`/api/connections/${kind}`, { method: "PUT", body: JSON.stringify(values) }),
  register: (name: string, username: string, password: string) =>
    call<{ user: User }>("/api/register", { method: "POST", body: JSON.stringify({ name, username, password }) }),
  session: () => call<{ user: User | null }>("/api/session"),
  signIn: (username: string, password: string) =>
    call<{ user: User }>("/api/session", { method: "POST", body: JSON.stringify({ username, password }) }),
  signOut: () => call<{ ok: boolean }>("/api/session", { method: "DELETE" }),
  home: () => call<Home>("/api/home"),
  discover: () => call<{ day: string; sections: DiscoverSection[] }>(`/api/discover?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  library: () => call<{ tracks: Track[]; importsNeedingYou: number }>("/api/library"),
  imports: () => call<{ items: Import[]; lookalikes?: Lookalike[] }>("/api/imports"),
  lookalikeYes: (id: number) => call<{ title: string; already: boolean }>(`/api/lookalikes/${id}/yes`, { method: "POST" }),
  lookalikeNo: (id: number) => call<unknown>(`/api/lookalikes/${id}/no`, { method: "POST" }),
  search: (q: string) => call<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`),
  album: (id: string) => call<AlbumDetail>(`/api/albums/${seg(id)}`),
  artist: (id: string) => call<ArtistDetail>(`/api/artists/${seg(id)}`),
  starTrack: (id: string) => call<Track>(`/api/tracks/${seg(id)}/star`, { method: "POST" }),
  starTracks: (ids: string[]) => call<{ starred: string[] }>("/api/tracks/star", { method: "POST", body: JSON.stringify({ ids }) }),
  unstarTrack: (id: string) => call<Unstarred>(`/api/tracks/${seg(id)}/star`, { method: "DELETE" }),
  starAlbum: (id: string) => call<AlbumDetail>(`/api/albums/${seg(id)}/star`, { method: "POST" }),
  unstarAlbum: (id: string) => call<Unstarred>(`/api/albums/${seg(id)}/star`, { method: "DELETE" }),
  restoreStars: (trackIds: string[], removedAt: number) =>
    call<{ restored: number }>("/api/stars/restore", { method: "POST", body: JSON.stringify({ trackIds, removedAt }) }),
  played: (id: string, startedAt: number) =>
    call<unknown>(`/api/tracks/${seg(id)}/played`, { method: "POST", body: JSON.stringify({ startedAt }) }),
  nowPlaying: (id: string) => call<unknown>(`/api/tracks/${seg(id)}/now-playing`, { method: "POST" }),
  updateMe: (name: string) => call<{ user: User }>("/api/me", { method: "PATCH", body: JSON.stringify({ name }) }),
  changePassword: (current: string, next: string) =>
    call<{ ok: boolean; signedOut: number }>("/api/me/password", { method: "POST", body: JSON.stringify({ current, next }) }),
  signOutOthers: () => call<{ signedOut: number }>("/api/me/sign-out-others", { method: "POST" }),
  playlists: () => call<{ playlists: Playlist[] }>("/api/playlists"),
  createPlaylist: (name: string, trackIds: string[]) => call<Playlist>("/api/playlists", { method: "POST", body: JSON.stringify({ name, trackIds }) }),
  changePlaylist: (id: number, patch: { name?: string; trackIds?: string[] }) =>
    call<Playlist>(`/api/playlists/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deletePlaylist: (id: number) => call<unknown>(`/api/playlists/${id}`, { method: "DELETE" }),
  restorePlaylist: (id: number) => call<Playlist>(`/api/playlists/${id}/restore`, { method: "POST" }),
  addToPlaylist: (id: number, trackIds: string[], at?: number) =>
    call<Playlist & { added: number }>(`/api/playlists/${id}/songs`, { method: "POST", body: JSON.stringify({ trackIds, at }) }),
  removeFromPlaylist: (id: number, trackId: string) => call<Playlist>(`/api/playlists/${id}/songs/${seg(trackId)}`, { method: "DELETE" }),
  scrobbling: () => call<Scrobbling>("/api/scrobbling"),
  activity: () => call<Activity>("/api/activity"),
  preferences: () => call<Preferences>("/api/preferences"),
  flacCheck: () => call<FlacSummary>("/api/flac-check"),
  setFlacCheck: (patch: { on?: boolean; action?: "replace" | "mark" }) => call<FlacSummary>("/api/flac-check", { method: "PATCH", body: JSON.stringify(patch) }),
  scanLibrary: () => call<FlacSummary>("/api/flac-check/scan", { method: "POST" }),
  stopScan: () => call<FlacSummary>("/api/flac-check/scan", { method: "DELETE" }),
  songCheck: (trackId: string) => call<{ check: FlacCheck; picture: FlacPicture; upgrade: FlacUpgrade }>(`/api/tracks/${seg(trackId)}/flac-check`),
  findBetter: (trackId: string) => call<unknown>(`/api/tracks/${seg(trackId)}/flac-check/better`, { method: "POST" }),
  keepCopy: (trackId: string) => call<unknown>(`/api/tracks/${seg(trackId)}/flac-check/keep`, { method: "POST" }),
  setPreferences: (patch: Partial<Preferences>) =>
    call<Preferences>("/api/preferences", { method: "PATCH", body: JSON.stringify(patch) }),
  copies: (albumId: string, fresh = false) => call<Copies>(`/api/albums/${seg(albumId)}/copies${fresh ? "?fresh=1" : ""}`),
  useCopy: (albumId: string, copy: string) => call<unknown>(`/api/albums/${seg(albumId)}/copies/${seg(copy)}/use`, { method: "POST" }),
  blockCopy: (albumId: string, copy: string, on: boolean) =>
    call<unknown>(`/api/albums/${seg(albumId)}/copies/${seg(copy)}/block`, { method: on ? "POST" : "DELETE" }),
  uploadNzb: (albumId: string, file: File) => sendFile<unknown>(`/api/albums/${seg(albumId)}/nzb`, file),
  uploadLooseNzb: (file: File) => sendFile<{ id: string }>("/api/imports/nzb", file),
  adoptImport: (id: string, albumId: string, tracks?: string[]) =>
    call<unknown>(`/api/imports/${seg(id)}/adopt`, { method: "POST", body: JSON.stringify({ albumId, tracks }) }),
  importHealth: () => call<ImportHealth>("/api/imports/health"),
  retryImport: (id: string) => call<{ id: string }>(`/api/imports/${seg(id)}/retry`, { method: "POST" }),
  retryAlbum: (albumId: string) => call<unknown>(`/api/albums/${seg(albumId)}/retry`, { method: "POST" }),
  ignoreImport: (id: string) => call<unknown>(`/api/imports/${seg(id)}/ignore`, { method: "POST" }),
  removeImport: (id: string) => call<unknown>(`/api/imports/${seg(id)}`, { method: "DELETE" }),
  lookAgain: (albumId: string) => call<unknown>(`/api/albums/${seg(albumId)}/look-again`, { method: "POST" }),
  connectListenBrainz: (token: string) => call<Scrobbling>("/api/scrobbling/listenbrainz", { method: "POST", body: JSON.stringify({ token }) }),
  startLastfm: (apiKey: string, secret: string) =>
    call<{ url: string }>("/api/scrobbling/lastfm/start", { method: "POST", body: JSON.stringify({ apiKey, secret, origin: location.origin }) }),
  disconnect: (service: "lastfm" | "listenbrainz") => call<Scrobbling>(`/api/scrobbling/${service}`, { method: "DELETE" }),
  backups: () => call<Backups>("/api/backups"),
  backUp: () => call<Backup>("/api/backups", { method: "POST" }),
  uploadBackup: (file: File) => sendRaw<Backup>("/api/backups/upload", file),
  restoreBackup: (name: string) => call<{ stars: number; listens: number }>(`/api/backups/${encodeURIComponent(name)}/restore`, { method: "POST" }),
  backupUrl: (name: string) => `/api/backups/${encodeURIComponent(name)}`,
  appLatest: () => call<AppRelease>("/api/app/latest"),
  apkUrl: "/api/app/apk",
  appLink: () => call<{ path: string; lastsMs: number }>("/api/app/link", { method: "POST" }),
  streamUrl: (id: string) => `/api/tracks/${seg(id)}/stream`,
};

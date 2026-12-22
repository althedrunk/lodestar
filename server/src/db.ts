// Lodestar's own data: the catalogue entries you've touched, your stars, where each song's
// file sits in InfiniDysk, and the releases tried for each album. Node's built-in SQLite.
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";

mkdirSync(config.dataDir, { recursive: true });
const DATABASE = path.join(config.dataDir, "lodestar.sqlite");

// A backup waiting to be restored (see backups.ts, or put there by hand) takes over before
// anything opens the database. The one it replaces is set aside rather than deleted.
export const PENDING_RESTORE = path.join(config.dataDir, "restore.sqlite");
const restoring = existsSync(PENDING_RESTORE);
if (restoring) {
  const aside = path.join(config.dataDir, "before-restore.sqlite");
  // If a crash came between the two renames below, the old one is already aside: leave it be.
  if (existsSync(DATABASE)) {
    for (const end of ["", "-wal", "-shm"]) rmSync(aside + end, { force: true });
    for (const end of ["-wal", "-shm", ""]) if (existsSync(DATABASE + end)) renameSync(DATABASE + end, aside + end);
  }
  renameSync(PENDING_RESTORE, DATABASE);
}
export const db = new DatabaseSync(DATABASE);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS albums (
    id TEXT PRIMARY KEY,              -- "dz:<deezer album id>"
    artist_id TEXT,
    artist_name TEXT NOT NULL,
    title TEXT NOT NULL,
    record_type TEXT,                 -- album, single, ep, compile
    year INTEGER,
    cover TEXT,
    track_count INTEGER,
    duration_s INTEGER,
    upc TEXT,
    fetched_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY,              -- "dz:<deezer track id>"
    album_id TEXT NOT NULL REFERENCES albums(id),
    artist_name TEXT NOT NULL,
    title TEXT NOT NULL,
    disc INTEGER NOT NULL DEFAULT 1,
    number INTEGER NOT NULL,
    duration_s INTEGER,
    isrc TEXT
  );
  CREATE INDEX IF NOT EXISTS tracks_album ON tracks(album_id);

  -- A star is the request: a starred song without a file is still being found.
  CREATE TABLE IF NOT EXISTS stars (
    track_id TEXT PRIMARY KEY REFERENCES tracks(id),
    starred_at INTEGER NOT NULL,
    removed_at INTEGER                -- unstarred; purged from InfiniDysk after the undo window
  );

  CREATE TABLE IF NOT EXISTS files (
    track_id TEXT PRIMARY KEY REFERENCES tracks(id),
    path TEXT NOT NULL,               -- inside this container, under the InfiniDysk mount
    dysk_path TEXT NOT NULL,          -- InfiniDysk's own path, /content/<category>/<job>/...
    grab_id INTEGER,
    format TEXT,
    bitrate INTEGER,
    sample_rate INTEGER,
    bit_depth INTEGER,
    size INTEGER,
    added_at INTEGER NOT NULL,
    checked_at INTEGER
  );

  -- Each Usenet release tried for an album, and how it went.
  CREATE TABLE IF NOT EXISTS grabs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    album_id TEXT NOT NULL REFERENCES albums(id),
    guid TEXT NOT NULL,
    release TEXT NOT NULL,
    url TEXT NOT NULL,
    indexer TEXT,
    size INTEGER,
    format TEXT,
    nzo_id TEXT,
    dir TEXT,                         -- /content/<category>/<job>
    status TEXT NOT NULL,             -- importing, done, failed
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS grabs_album ON grabs(album_id);
  CREATE INDEX IF NOT EXISTS grabs_status ON grabs(status);

  -- Search results for an album, kept for a while so retries don't search again.
  CREATE TABLE IF NOT EXISTS album_search (
    album_id TEXT PRIMARY KEY REFERENCES albums(id),
    candidates TEXT NOT NULL,         -- JSON list, best first
    searched_at INTEGER NOT NULL,
    next_try_at INTEGER,              -- set when every candidate failed
    note TEXT
  );

  -- Each time a song is listened to (past 30 seconds or halfway), for the home page.
  CREATE TABLE IF NOT EXISTS plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    played_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS plays_time ON plays(played_at);

  -- The people who can sign in. The first account is made on the welcome screen; after
  -- that, sign-up is closed.
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,      -- scrypt, with its settings and salt
    created_at INTEGER NOT NULL
  );

  -- Website sign-ins. Only a hash of the cookie's value is kept.
  CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );
`);

db.exec(`
  -- Server-wide choices made in Settings, such as which kind of copy to prefer.
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Copies you've said are wrong. Never picked again, for any album.
  CREATE TABLE IF NOT EXISTS blocklist (
    guid TEXT PRIMARY KEY,
    album_id TEXT,
    release TEXT NOT NULL,
    blocked_at INTEGER NOT NULL
  );

  -- A copy you chose yourself for an album; the worker tries it next, once.
  CREATE TABLE IF NOT EXISTS album_pick (
    album_id TEXT PRIMARY KEY,
    guid TEXT NOT NULL,
    chosen_at INTEGER NOT NULL
  );

  -- Files that might be a starred song the catalogue names differently: same length, no
  -- name match. Kept in InfiniDysk until you say yes (it becomes the song's file) or no.
  CREATE TABLE IF NOT EXISTS lookalikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    grab_id INTEGER,
    item_id TEXT,
    path TEXT NOT NULL,
    dysk_path TEXT NOT NULL,
    title TEXT NOT NULL,              -- the file's own title (tag, else its name)
    duration_s INTEGER,
    format TEXT,
    bitrate INTEGER,
    sample_rate INTEGER,
    bit_depth INTEGER,
    size INTEGER,
    created_at INTEGER NOT NULL
  );

  -- Look-alikes you said no to: that file title is never offered for that song again, from
  -- whichever release it turns up in.
  CREATE TABLE IF NOT EXISTS lookalike_noes (
    track_id TEXT NOT NULL,
    title_key TEXT NOT NULL,          -- the file's title, lower case, letters and digits only
    said_at INTEGER NOT NULL,
    PRIMARY KEY (track_id, title_key)
  );

  -- NZBs that reached Lodestar's InfiniDysk category without Lodestar choosing them: added
  -- in InfiniDysk itself, or uploaded without saying which album. Lodestar works out the album.
  CREATE TABLE IF NOT EXISTS imports (
    nzo_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    dir TEXT,
    status TEXT NOT NULL,             -- importing, checking, needs-you, adopted, failed, ignored, removed
    album_id TEXT,
    suggestions TEXT,                 -- JSON: albums it might be, best first
    songs TEXT,                       -- JSON: its songs, when it waits for you to choose which to keep
    note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Everything you've listened to: Lodestar's own plays, plus history brought in from Spotify,
  -- Last.fm or ListenBrainz. Only for stats; importing history never stars anything.
  CREATE TABLE IF NOT EXISTS listens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    played_at INTEGER NOT NULL,       -- when it started, ms
    ms_played INTEGER,                -- how long it played, when the source says
    artist TEXT NOT NULL,
    title TEXT NOT NULL,
    album TEXT,
    match_key TEXT NOT NULL,          -- simplified artist|title, to spot one listen from two sources
    source TEXT NOT NULL,             -- lodestar, spotify, lastfm, listenbrainz
    history_import INTEGER,           -- the import that brought it in
    track_id TEXT,                    -- the Lodestar song, for its own plays
    skipped INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS listens_time ON listens(played_at);
  CREATE INDEX IF NOT EXISTS listens_key ON listens(match_key, played_at);
  CREATE INDEX IF NOT EXISTS listens_import ON listens(history_import);

  -- Songs from listening history matched to the catalogue, once, so Discover can offer them
  -- to play and star. track_id is NULL when the catalogue had no such song.
  CREATE TABLE IF NOT EXISTS history_songs (
    match_key TEXT PRIMARY KEY,
    track_id TEXT,
    song TEXT,                        -- the catalogue song, as JSON (title, artist, album...)
    looked_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS history_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,             -- spotify, lastfm, listenbrainz
    label TEXT NOT NULL,              -- a file name or an account name
    status TEXT NOT NULL,             -- reading, done, failed
    added INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0,
    ignored INTEGER NOT NULL DEFAULT 0,
    first_at INTEGER,
    last_at INTEGER,
    note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Pictures for names that only exist in imported history (top artists and albums in Stats).
  CREATE TABLE IF NOT EXISTS art_lookup (
    kind TEXT NOT NULL,               -- artist, album
    key TEXT NOT NULL,
    catalog_id TEXT,
    picture TEXT,
    looked_at INTEGER NOT NULL,
    PRIMARY KEY (kind, key)
  );

  -- Lyrics from LRCLIB, kept once found. A miss is kept too (found = 0) and tried again a week later.
  CREATE TABLE IF NOT EXISTS lyrics (
    key TEXT PRIMARY KEY,             -- track id, or "artist|title" for a song not in the library
    found INTEGER NOT NULL,
    synced TEXT,                      -- LRC, one "[mm:ss.xx] line" per line
    plain TEXT,
    instrumental INTEGER NOT NULL DEFAULT 0,
    looked_at INTEGER NOT NULL
  );

  -- Playlists made from your stars (see playlists.ts).
  CREATE TABLE IF NOT EXISTS playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER                -- deleted; kept a day for Undo
  );
  CREATE TABLE IF NOT EXISTS playlist_songs (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    position INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
  );

  -- Connected scrobbling services (Last.fm, ListenBrainz). Their keys never leave the server.
  CREATE TABLE IF NOT EXISTS integrations (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service TEXT NOT NULL,
    data TEXT NOT NULL,               -- JSON
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, service)
  );

  -- Listens a service couldn't take yet, tried again with growing gaps.
  CREATE TABLE IF NOT EXISTS scrobble_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service TEXT NOT NULL,
    listen TEXT NOT NULL,             -- JSON
    tries INTEGER NOT NULL DEFAULT 0,
    next_try_at INTEGER NOT NULL,
    error TEXT
  );
`);

// Sessions from before accounts existed have no user; they're dropped.
if (!(db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).some((c) => c.name === "user_id")) {
  db.exec("DROP TABLE sessions; CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);");
}

// Sessions made for another device (a TV signed in from the phone) carry its name, so you can
// see and sign them out in Settings. Browser sign-ins leave it empty.
if (!(db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).some((c) => c.name === "device")) {
  db.exec("ALTER TABLE sessions ADD COLUMN device TEXT");
}

// Grabs remember whether you chose the copy yourself (from the Copies sheet).
if (!(db.prepare("PRAGMA table_info(grabs)").all() as Array<{ name: string }>).some((c) => c.name === "chosen")) {
  db.exec("ALTER TABLE grabs ADD COLUMN chosen INTEGER NOT NULL DEFAULT 0");
}

// A failed copy you asked to try again (see copies.ts): the worker may pick it once more.
if (!(db.prepare("PRAGMA table_info(grabs)").all() as Array<{ name: string }>).some((c) => c.name === "retry")) {
  db.exec("ALTER TABLE grabs ADD COLUMN retry INTEGER NOT NULL DEFAULT 0");
}

// The FLAC check's result for each file (see spectrum.ts). fc_upgrade: 0 nothing to do,
// 1 looking for a better copy, 2 none found so this one stays, 3 you said keep it.
if (!(db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string }>).some((c) => c.name === "fc_verdict")) {
  db.exec(`ALTER TABLE files ADD COLUMN fc_verdict TEXT;
    ALTER TABLE files ADD COLUMN fc_cutoff INTEGER;
    ALTER TABLE files ADD COLUMN fc_note TEXT;
    ALTER TABLE files ADD COLUMN fc_at INTEGER;
    ALTER TABLE files ADD COLUMN fc_upgrade INTEGER NOT NULL DEFAULT 0;`);
}

// Volume levelling (see level.ts): the song's gain in dB to reach the reference level, its
// peak (1.0 = full scale), where they came from ("tag" or "measured"), and when it was looked at.
if (!(db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string }>).some((c) => c.name === "rg_gain")) {
  db.exec(`ALTER TABLE files ADD COLUMN rg_gain REAL;
    ALTER TABLE files ADD COLUMN rg_peak REAL;
    ALTER TABLE files ADD COLUMN rg_source TEXT;
    ALTER TABLE files ADD COLUMN rg_at INTEGER;`);
}

// Imports can wait for you to choose which of their songs to keep.
if (!(db.prepare("PRAGMA table_info(imports)").all() as Array<{ name: string }>).some((c) => c.name === "songs")) {
  db.exec("ALTER TABLE imports ADD COLUMN songs TEXT");
}

// Lodestar's own plays from before the listens table existed join it once.
if ((db.prepare("SELECT COUNT(*) AS n FROM listens").get() as { n: number }).n === 0) {
  const rows = db.prepare(`SELECT p.played_at, p.track_id, t.artist_name, t.title, t.duration_s, a.title AS album
    FROM plays p JOIN tracks t ON t.id = p.track_id LEFT JOIN albums a ON a.id = t.album_id`).all() as
    Array<{ played_at: number; track_id: string; artist_name: string; title: string; duration_s: number | null; album: string | null }>;
  const insert = db.prepare(`INSERT INTO listens (played_at, ms_played, artist, title, album, match_key, source, track_id)
    VALUES (?, ?, ?, ?, ?, ?, 'lodestar', ?)`);
  for (const r of rows) {
    // Plays were stamped when they counted, about halfway through.
    const ms = r.duration_s ? r.duration_s * 1000 : null;
    insert.run(r.played_at - Math.round((ms ?? 0) / 2), ms, r.artist_name, r.title, r.album, matchKey(r.artist_name, r.title), r.track_id);
  }
}

// Remembered until the songs' files have been checked against InfiniDysk (backups.ts).
if (restoring) db.exec("INSERT INTO settings (key, value) VALUES ('restored', '1') ON CONFLICT(key) DO NOTHING");

export const now = () => Date.now();

// node:sqlite returns rows as plain objects; these helpers keep call sites short.
export function all<T>(sql: string, ...params: Array<string | number | null>): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T>(sql: string, ...params: Array<string | number | null>): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(sql: string, ...params: Array<string | number | null>) {
  return db.prepare(sql).run(...params);
}

export function transaction<T>(work: () => T): T {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export interface AlbumRow {
  id: string;
  artist_id: string | null;
  artist_name: string;
  title: string;
  record_type: string | null;
  year: number | null;
  cover: string | null;
  track_count: number | null;
  duration_s: number | null;
  upc: string | null;
  fetched_at: number;
}

export interface TrackRow {
  id: string;
  album_id: string;
  artist_name: string;
  title: string;
  disc: number;
  number: number;
  duration_s: number | null;
  isrc: string | null;
}

export interface GrabRow {
  id: number;
  album_id: string;
  guid: string;
  release: string;
  url: string;
  indexer: string | null;
  size: number | null;
  format: string | null;
  nzo_id: string | null;
  dir: string | null;
  status: "importing" | "adopting" | "done" | "failed" | "replaced";
  error: string | null;
  chosen: number;
  retry: number;
  created_at: number;
  updated_at: number;
}

export interface UserRow {
  id: number;
  username: string;
  name: string;
  password_hash: string;
  created_at: number;
}

// One listen seen by two services (Spotify and Last.fm, say) should count once. This simplifies
// names so "Song (2011 Remaster)" by "Artist feat. Someone" matches "song" by "artist".
export function matchKey(artist: string, title: string): string {
  const simple = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\s*[([].*?[)\]]/g, " ")
    .replace(/\s+-\s+.*(remaster|version|edit|mix|mono|stereo|live|single).*$/i, "")
    .replace(/&/g, " and ").replace(/['’`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const lead = artist.split(/\s+(?:feat\.?|ft\.?|featuring|with|x)\s+|\s*[,;/]\s*/i)[0] ?? artist;
  return `${simple(lead) || simple(artist)}|${simple(title) || title.toLowerCase().trim()}`;
}

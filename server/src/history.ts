// Listening history: bringing in what you played elsewhere (Spotify's data download, Last.fm,
// ListenBrainz) so Stats covers more than Lodestar's own plays. History only: nothing is
// starred. A listen two services both know about (Spotify scrobbled to Last.fm, or Lodestar's
// own scrobbles) is counted once: the same song starting within five minutes is a duplicate.
import { inflateRawSync } from "node:zlib";
import { all, get, matchKey, now, run, transaction } from "./db.ts";
import { log, message } from "./log.ts";

export type HistorySource = "spotify" | "lastfm" | "listenbrainz";

export interface IncomingListen {
  playedAt: number;            // start, ms
  msPlayed: number | null;
  artist: string;
  title: string;
  album: string | null;
  skipped?: boolean;
}

export class HistoryError extends Error {}

const SAME_LISTEN_MS = 5 * 60_000;
// Spotify counts a stream once it has played for 30 seconds; shorter ones are left out.
const SPOTIFY_MIN_MS = 30_000;

interface ImportRow {
  id: number; source: HistorySource; label: string; status: "reading" | "done" | "failed";
  added: number; duplicates: number; ignored: number; first_at: number | null; last_at: number | null;
  note: string | null; created_at: number; updated_at: number;
}

// ---------- Saving listens

function startImport(source: HistorySource, label: string): number {
  if (get("SELECT 1 FROM history_imports WHERE status = 'reading'")) {
    throw new HistoryError("Another import is still running. Wait for it to finish, then try again.");
  }
  const at = now();
  return Number(run(`INSERT INTO history_imports (source, label, status, created_at, updated_at) VALUES (?, ?, 'reading', ?, ?)`,
    source, label, at, at).lastInsertRowid);
}

function progress(id: number, note: string | null) {
  run("UPDATE history_imports SET note = ?, updated_at = ? WHERE id = ?", note, now(), id);
}

function finish(id: number, status: "done" | "failed", note: string | null) {
  run("UPDATE history_imports SET status = ?, note = ?, updated_at = ? WHERE id = ?", status, note, now(), id);
}

// Adds a batch, skipping listens already known. Returns how many were new.
function save(importId: number, source: HistorySource, batch: IncomingListen[], ignored = 0): number {
  // Another service's record of the same listen starts within five minutes of it. The same
  // service's record (importing a file twice) starts at the same second. A song played twice
  // in a row in one import counts twice.
  const seen = (key: string, at: number) => get(
    `SELECT 1 FROM listens WHERE match_key = ? AND played_at BETWEEN ? AND ?
       AND (source != ? OR (IFNULL(history_import, -1) != ? AND ABS(played_at - ?) < 2000)) LIMIT 1`,
    key, at - SAME_LISTEN_MS, at + SAME_LISTEN_MS, source, importId, at);
  let added = 0, duplicates = 0, first: number | null = null, last: number | null = null;
  transaction(() => {
    for (const l of batch) {
      const artist = l.artist.trim(), title = l.title.trim();
      if (!artist || !title || !Number.isFinite(l.playedAt) || l.playedAt <= 0) { ignored++; continue; }
      const key = matchKey(artist, title);
      if (seen(key, l.playedAt)) { duplicates++; continue; }
      run(`INSERT INTO listens (played_at, ms_played, artist, title, album, match_key, source, history_import, skipped)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        l.playedAt, l.msPlayed, artist, title, l.album?.trim() || null, key, source, importId, l.skipped ? 1 : 0);
      added++;
      first = first === null ? l.playedAt : Math.min(first, l.playedAt);
      last = last === null ? l.playedAt : Math.max(last, l.playedAt);
    }
    run(`UPDATE history_imports SET added = added + ?, duplicates = duplicates + ?, ignored = ignored + ?,
           first_at = CASE WHEN ? IS NULL THEN first_at WHEN first_at IS NULL OR ? < first_at THEN ? ELSE first_at END,
           last_at = CASE WHEN ? IS NULL THEN last_at WHEN last_at IS NULL OR ? > last_at THEN ? ELSE last_at END,
           updated_at = ? WHERE id = ?`,
      added, duplicates, ignored, first, first, first, last, last, last, now(), importId);
  });
  return added;
}

// Lodestar's own play, as it counts. Already scrobbled elsewhere, so a later Last.fm or
// ListenBrainz import sees it as a duplicate.
export function recordOwnPlay(trackId: string, startedAtS: number, artist: string, title: string, album: string | null, durationS: number | null) {
  run(`INSERT INTO listens (played_at, ms_played, artist, title, album, match_key, source, track_id) VALUES (?, ?, ?, ?, ?, ?, 'lodestar', ?)`,
    startedAtS * 1000, durationS ? durationS * 1000 : null, artist, title, album, matchKey(artist, title), trackId);
}

// ---------- Spotify: the "Extended streaming history" or "Account data" download

// Reads the files out of a zip without unpacking it to disk. Spotify's zips are plain
// (stored or deflated, no encryption, under 4 GB).
function unzip(data: Buffer): Array<{ name: string; read: () => Buffer }> {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new HistoryError("That zip file looks damaged. Download it from Spotify again.");
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const files: Array<{ name: string; read: () => Buffer }> = [];
  for (let n = 0; n < count; n++) {
    if (data.readUInt32LE(at) !== 0x02014b50) break;
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28), extra = data.readUInt16LE(at + 30), comment = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    at += 46 + nameLength + extra + comment;
    files.push({
      name,
      read: () => {
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const body = data.subarray(start, start + size);
        if (method === 0) return body;
        if (method === 8) return inflateRawSync(body);
        throw new HistoryError("That zip uses a packing Lodestar can't read. Unzip it and drop the JSON files instead.");
      },
    });
  }
  return files;
}

interface SpotifyExtended {
  ts?: string; ms_played?: number; skipped?: boolean | null;
  master_metadata_track_name?: string | null; master_metadata_album_artist_name?: string | null; master_metadata_album_album_name?: string | null;
}
interface SpotifyBasic { endTime?: string; artistName?: string; trackName?: string; msPlayed?: number }

function fromSpotify(entries: unknown[]): { listens: IncomingListen[]; ignored: number } {
  const listens: IncomingListen[] = [];
  let ignored = 0;
  for (const raw of entries) {
    const e = raw as SpotifyExtended & SpotifyBasic;
    if (e.ts !== undefined) {
      // Extended history: `ts` is when the stream ended. Podcasts and videos have no track name.
      if (!e.master_metadata_track_name || !e.master_metadata_album_artist_name || (e.ms_played ?? 0) < SPOTIFY_MIN_MS) { ignored++; continue; }
      const ended = Date.parse(e.ts);
      listens.push({ playedAt: ended - (e.ms_played ?? 0), msPlayed: e.ms_played ?? null, artist: e.master_metadata_album_artist_name,
        title: e.master_metadata_track_name, album: e.master_metadata_album_album_name ?? null, skipped: Boolean(e.skipped) });
    } else if (e.endTime !== undefined) {
      // Account data: "2024-03-01 18:22" in UTC, the end of the stream, no album.
      if (!e.trackName || !e.artistName || (e.msPlayed ?? 0) < SPOTIFY_MIN_MS || e.artistName === "Unknown Artist") { ignored++; continue; }
      const ended = Date.parse(`${e.endTime.replace(" ", "T")}:00Z`);
      listens.push({ playedAt: ended - (e.msPlayed ?? 0), msPlayed: e.msPlayed ?? null, artist: e.artistName, title: e.trackName, album: null });
    } else ignored++;
  }
  return { listens, ignored };
}

// Music files in Spotify's download; the rest (podcasts, video, settings) are skipped.
const isSpotifyHistory = (name: string) => /(Streaming_History_Audio|StreamingHistory_music|StreamingHistory\d)[^/]*\.json$/i.test(name)
  || (/\.json$/i.test(name) && /history/i.test(name) && !/video|podcast|search|inferences|playlist|library/i.test(name));

export function importSpotify(fileName: string, data: Buffer) {
  const zip = data.subarray(0, 4).toString("binary") === "PK\x03\x04";
  const files = zip ? unzip(data).filter((f) => isSpotifyHistory(f.name)) : [{ name: fileName, read: () => data }];
  if (!files.length) {
    throw new HistoryError("No listening history in that zip. It should hold files like Streaming_History_Audio_2023.json.");
  }
  // Check the first file before starting, so a wrong file says so straight away.
  const parse = (f: { name: string; read: () => Buffer }) => {
    let parsed: unknown;
    try { parsed = JSON.parse(f.read().toString("utf8")); } catch { throw new HistoryError(`${f.name.split("/").pop()} isn't a Spotify history file.`); }
    if (!Array.isArray(parsed)) throw new HistoryError(`${f.name.split("/").pop()} isn't a Spotify history file.`);
    return parsed as unknown[];
  };
  const firstEntries = parse(files[0]!);
  if (firstEntries.length && !fromSpotify(firstEntries.slice(0, 50)).listens.length && !fromSpotify(firstEntries.slice(0, 50)).ignored) {
    throw new HistoryError("That doesn't look like Spotify listening history.");
  }
  const id = startImport("spotify", fileName);
  // Each file in turn, so only one is held in memory at a time.
  void (async () => {
    try {
      for (const [i, f] of files.entries()) {
        progress(id, files.length > 1 ? `Reading file ${i + 1} of ${files.length}` : "Reading");
        const { listens, ignored } = fromSpotify(i === 0 ? firstEntries : parse(f));
        for (let at = 0; at < listens.length; at += 2000) {
          save(id, "spotify", listens.slice(at, at + 2000), at === 0 ? ignored : 0);
          await new Promise((r) => setImmediate(r));
        }
      }
      finish(id, "done", null);
    } catch (e) {
      log.warn(`Spotify history: ${message(e)}`);
      finish(id, "failed", e instanceof HistoryError ? e.message : "Something went wrong reading that file.");
    }
  })();
  return id;
}

// ---------- Last.fm: every scrobble, newest first, 200 a page

interface LastfmTrack {
  artist?: { "#text"?: string; name?: string }; name?: string; album?: { "#text"?: string };
  date?: { uts?: string }; "@attr"?: { nowplaying?: string };
}
interface LastfmPage { recenttracks?: { track?: LastfmTrack[] | LastfmTrack; "@attr"?: { totalPages?: string; total?: string } }; error?: number; message?: string }

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchJson<T>(url: string, what: string, init: RequestInit = {}): Promise<{ body: T; response: Response }> {
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try { response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }); }
    catch { if (attempt >= 4) throw new HistoryError(`Couldn't reach ${what}. Try again later.`); await pause(2000 * attempt); continue; }
    if ((response.status === 429 || response.status >= 500) && attempt < 5) {
      const wait = Number(response.headers.get("x-ratelimit-reset-in") ?? response.headers.get("retry-after") ?? 0);
      await pause(Math.max(wait * 1000, 2000 * attempt));
      continue;
    }
    const body = await response.json().catch(() => null) as T | null;
    if (body === null) throw new HistoryError(`${what} sent something Lodestar couldn't read.`);
    return { body, response };
  }
}

export async function importLastfm(user: string, apiKey: string) {
  const name = user.trim();
  if (!name) throw new HistoryError("Enter your Last.fm username");
  if (!apiKey.trim()) throw new HistoryError("Enter a Last.fm API key");
  const page = (n: number) => fetchJson<LastfmPage>(`https://ws.audioscrobbler.com/2.0/?${new URLSearchParams({
    method: "user.getrecenttracks", user: name, api_key: apiKey.trim(), format: "json", limit: "200", page: String(n),
  })}`, "Last.fm");
  // The first page shows whether the name and key work before the import starts.
  const first = (await page(1)).body;
  if (first.error === 10 || first.error === 26) throw new HistoryError("Last.fm didn't accept that API key.");
  if (first.error === 6) throw new HistoryError("Last.fm doesn't know that username.");
  if (first.error || !first.recenttracks) throw new HistoryError(first.message ? `Last.fm: ${first.message}` : "Last.fm didn't answer properly.");
  const pages = Number(first.recenttracks["@attr"]?.totalPages ?? 1);
  const id = startImport("lastfm", name);
  const toListens = (p: LastfmPage) => {
    const tracks = p.recenttracks?.track ? ([] as LastfmTrack[]).concat(p.recenttracks.track) : [];
    return tracks.filter((t) => !t["@attr"]?.nowplaying && t.date?.uts).map((t): IncomingListen => ({
      playedAt: Number(t.date!.uts) * 1000, msPlayed: null,
      artist: t.artist?.["#text"] ?? t.artist?.name ?? "", title: t.name ?? "", album: t.album?.["#text"] || null,
    }));
  };
  void (async () => {
    try {
      save(id, "lastfm", toListens(first));
      for (let n = 2; n <= pages; n++) {
        progress(id, `Reading page ${n} of ${pages}`);
        const { body } = await page(n);
        if (body.error) throw new HistoryError(`Last.fm stopped answering at page ${n} of ${pages}. Import again later to pick up the rest.`);
        save(id, "lastfm", toListens(body));
        await pause(250);
      }
      finish(id, "done", null);
    } catch (e) {
      log.warn(`Last.fm history: ${message(e)}`);
      finish(id, "failed", e instanceof HistoryError ? e.message : "Something went wrong talking to Last.fm. Import again to pick up the rest.");
    }
  })();
  return id;
}

// ---------- ListenBrainz: public listens, newest first, 1,000 at a time

interface LbListen { listened_at?: number; track_metadata?: { artist_name?: string; track_name?: string; release_name?: string; additional_info?: { duration_ms?: number } } }
interface LbPage { payload?: { listens?: LbListen[]; count?: number }; error?: string; code?: number }

export async function importListenBrainz(user: string, token: string | null) {
  const name = user.trim();
  if (!name) throw new HistoryError("Enter your ListenBrainz username");
  const headers: Record<string, string> = token ? { Authorization: `Token ${token}` } : {};
  const page = (maxTs?: number) => fetchJson<LbPage>(`https://api.listenbrainz.org/1/user/${encodeURIComponent(name)}/listens?${new URLSearchParams({
    count: "1000", ...(maxTs ? { max_ts: String(maxTs) } : {}),
  })}`, "ListenBrainz", { headers });
  const first = await page();
  if (first.response.status === 404) throw new HistoryError("ListenBrainz doesn't know that username.");
  if (!first.body.payload) throw new HistoryError(first.body.error ? `ListenBrainz: ${first.body.error}` : "ListenBrainz didn't answer properly.");
  const id = startImport("listenbrainz", name);
  const toListens = (listens: LbListen[]) => listens.map((l): IncomingListen => ({
    playedAt: (l.listened_at ?? 0) * 1000, msPlayed: l.track_metadata?.additional_info?.duration_ms ?? null,
    artist: l.track_metadata?.artist_name ?? "", title: l.track_metadata?.track_name ?? "", album: l.track_metadata?.release_name ?? null,
  }));
  void (async () => {
    try {
      let batch = first.body.payload?.listens ?? [];
      let total = 0;
      while (batch.length) {
        save(id, "listenbrainz", toListens(batch));
        total += batch.length;
        const oldest = Math.min(...batch.map((l) => l.listened_at ?? Infinity));
        progress(id, `Read ${total.toLocaleString("en-GB")} listens, back to ${new Date(oldest * 1000).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}`);
        const next = await page(oldest);
        if (next.response.headers.get("x-ratelimit-remaining") === "0") await pause(Number(next.response.headers.get("x-ratelimit-reset-in") ?? 5) * 1000);
        batch = next.body.payload?.listens ?? [];
      }
      finish(id, "done", null);
    } catch (e) {
      log.warn(`ListenBrainz history: ${message(e)}`);
      finish(id, "failed", e instanceof HistoryError ? e.message : "Something went wrong talking to ListenBrainz. Import again to pick up the rest.");
    }
  })();
  return id;
}

// ---------- The list on the Import page

export function listHistoryImports() {
  return all<ImportRow>("SELECT * FROM history_imports ORDER BY id DESC LIMIT 30").map((r) => ({
    id: r.id, source: r.source, label: r.label, status: r.status, added: r.added, duplicates: r.duplicates, ignored: r.ignored,
    firstAt: r.first_at, lastAt: r.last_at, note: r.note, at: r.created_at,
  }));
}

export function historyTotals() {
  const rows = all<{ source: string; n: number }>("SELECT source, COUNT(*) AS n FROM listens GROUP BY source");
  return Object.fromEntries(rows.map((r) => [r.source, r.n])) as Record<string, number>;
}

// Takes an import's listens back out (a wrong file, say).
export function removeHistoryImport(id: number) {
  const row = get<ImportRow>("SELECT * FROM history_imports WHERE id = ?", id);
  if (!row) throw new HistoryError("That import isn't there any more.");
  if (row.status === "reading") throw new HistoryError("Wait for it to finish first.");
  transaction(() => {
    run("DELETE FROM listens WHERE history_import = ?", id);
    run("DELETE FROM history_imports WHERE id = ?", id);
  });
}

// An import cut short by a restart can't carry on; importing again picks up the rest.
export function markInterruptedImports() {
  run(`UPDATE history_imports SET status = 'failed', note = 'Stopped when Lodestar restarted. Import again to pick up the rest; nothing is counted twice.',
       updated_at = ? WHERE status = 'reading'`, now());
}

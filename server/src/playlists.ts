// Playlists: songs from your stars, in an order you choose. A playlist only ever shows songs
// that are in your stars. Unstar one and it leaves its playlists too, but its place is kept, so
// Undo (or starring it again) puts it back where it was. A deleted playlist is kept for a day so
// Undo can bring it back.
import { all, get, now, run, transaction } from "./db.ts";

export class PlaylistError extends Error {
  status: 400 | 404;
  constructor(text: string, status: 400 | 404 = 400) { super(text); this.status = status; }
}

export interface Playlist { id: number; name: string; createdAt: number; updatedAt: number; trackIds: string[] }
interface Row { id: number; name: string; created_at: number; updated_at: number }

const UNDO_MS = 24 * 3600 * 1000;
export const MAX_NAME = 80;

const STARRED = "SELECT track_id FROM stars WHERE removed_at IS NULL";

function view(row: Row): Playlist {
  const songs = all<{ track_id: string }>(
    `SELECT track_id FROM playlist_songs WHERE playlist_id = ? AND track_id IN (${STARRED}) ORDER BY position`, row.id);
  return { id: row.id, name: row.name, createdAt: row.created_at, updatedAt: row.updated_at, trackIds: songs.map((s) => s.track_id) };
}

function find(id: number): Row {
  const row = Number.isSafeInteger(id) ? get<Row>("SELECT * FROM playlists WHERE id = ? AND deleted_at IS NULL", id) : undefined;
  if (!row) throw new PlaylistError("That playlist isn't there any more", 404);
  return row;
}

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new PlaylistError("Give the playlist a name");
  if (name.length > MAX_NAME) throw new PlaylistError(`A playlist's name can be up to ${MAX_NAME} characters`);
  return name;
}

const idList = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((x): x is string => typeof x === "string"))] : [];

const touch = (id: number) => run("UPDATE playlists SET updated_at = ? WHERE id = ?", now(), id);

// Every song's place, hidden (unstarred) ones included, first to last.
const places = (id: number) =>
  all<{ track_id: string }>("SELECT track_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position", id).map((r) => r.track_id);

function writeOrder(id: number, order: string[]) {
  order.forEach((trackId, position) => run("UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND track_id = ?", position, id, trackId));
}

// Newest change first, so the one you're working on is at hand.
export function listPlaylists(): Playlist[] {
  return all<Row>("SELECT * FROM playlists WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC").map(view);
}

// Puts starred songs into a playlist, at the end or before the song now at `at`. Songs already
// in it stay where they are. Gives back how many went in.
function put(id: number, trackIds: string[], at?: number): number {
  const starred = new Set(all<{ track_id: string }>(STARRED).map((r) => r.track_id));
  const order = places(id);
  const inIt = new Set(order);
  // A song whose star was taken away and given back counts as in it already.
  const fresh = trackIds.filter((t) => starred.has(t) && !inIt.has(t));
  if (!fresh.length) return 0;
  // `at` counts the songs you can see, so find that song's true place among the hidden ones.
  const next = at === undefined ? undefined : order.filter((t) => starred.has(t))[at];
  order.splice(next === undefined ? order.length : order.indexOf(next), 0, ...fresh);
  for (const t of fresh) run("INSERT INTO playlist_songs (playlist_id, track_id, position, added_at) VALUES (?, ?, 0, ?)", id, t, now());
  writeOrder(id, order);
  touch(id);
  return fresh.length;
}

export function createPlaylist(body: { name?: unknown; trackIds?: unknown }): Playlist {
  const name = cleanName(body.name);
  run("DELETE FROM playlists WHERE deleted_at < ?", now() - UNDO_MS);
  return transaction(() => {
    const id = Number(run("INSERT INTO playlists (name, created_at, updated_at) VALUES (?, ?, ?)", name, now(), now()).lastInsertRowid);
    put(id, idList(body.trackIds));
    return view(find(id));
  });
}

// Renames it, or puts its songs in the order given. Songs the order leaves out (added from
// another device meanwhile, say) keep their order after the ones it names.
export function changePlaylist(id: number, body: { name?: unknown; trackIds?: unknown }): Playlist {
  find(id);
  const name = body.name === undefined ? null : cleanName(body.name);
  if (body.trackIds !== undefined && !Array.isArray(body.trackIds)) throw new PlaylistError("The new order should be a list of songs");
  return transaction(() => {
    if (name !== null) run("UPDATE playlists SET name = ? WHERE id = ?", name, id);
    if (body.trackIds !== undefined) {
      const before = places(id);
      const inIt = new Set(before);
      const wanted = idList(body.trackIds).filter((t) => inIt.has(t));
      const named = new Set(wanted);
      writeOrder(id, [...wanted, ...before.filter((t) => !named.has(t))]);
    }
    touch(id);
    return view(find(id));
  });
}

export function addSongs(id: number, body: { trackIds?: unknown; at?: unknown }): Playlist & { added: number } {
  find(id);
  const trackIds = idList(body.trackIds);
  if (!trackIds.length) throw new PlaylistError("No songs to add");
  const at = typeof body.at === "number" && Number.isSafeInteger(body.at) && body.at >= 0 ? body.at : undefined;
  return transaction(() => {
    const added = put(id, trackIds, at);
    return { ...view(find(id)), added };
  });
}

export function removeSong(id: number, trackId: string): Playlist {
  find(id);
  if (Number(run("DELETE FROM playlist_songs WHERE playlist_id = ? AND track_id = ?", id, trackId).changes)) touch(id);
  return view(find(id));
}

export function deletePlaylist(id: number) {
  find(id);
  run("UPDATE playlists SET deleted_at = ? WHERE id = ?", now(), id);
}

export function restorePlaylist(id: number): Playlist {
  if (Number.isSafeInteger(id)) run("UPDATE playlists SET deleted_at = NULL WHERE id = ?", id);
  return view(find(id));
}

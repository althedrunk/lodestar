// Copies of an album: every release the search source found, which one is in use, which
// failed, and which you've blocked. You can choose a copy yourself, block a wrong one, or
// search again. The browser only ever sees a short id for each copy, never its download
// link, which carries the search source's key.
import { createHash } from "node:crypto";
import { all, get, now, run, type AlbumRow, type GrabRow } from "./db.ts";
import * as dysk from "./infinidysk.ts";
import { log, message } from "./log.ts";
import { explain } from "./reasons.ts";
import type { Candidate } from "./sources/prowlarr.ts";
import { candidatesFor, fallbackChoice, isPreferredKind, note, qualityChoice, tick } from "./worker.ts";

export class CopyError extends Error {
  status: 400 | 404 | 409 | 502;
  constructor(text: string, status: 400 | 404 | 409 | 502 = 400) { super(text); this.status = status; }
}

const copyId = (guid: string) => createHash("sha256").update(guid).digest("hex").slice(0, 16);

function albumOrThrow(albumId: string): AlbumRow {
  const album = get<AlbumRow>("SELECT * FROM albums WHERE id = ?", albumId);
  if (!album) throw new CopyError("Star something on this album first", 404);
  return album;
}

export const starredCount = (albumId: string) => get<{ n: number }>(
  `SELECT COUNT(*) AS n FROM stars s JOIN tracks t ON t.id = s.track_id WHERE t.album_id = ? AND s.removed_at IS NULL`, albumId)?.n ?? 0;

// Grabs whose files are what you're hearing for this album now.
const inUseGrabs = (albumId: string) => new Set(all<{ grab_id: number }>(
  `SELECT DISTINCT f.grab_id FROM files f JOIN tracks t ON t.id = f.track_id WHERE t.album_id = ? AND f.grab_id IS NOT NULL`, albumId,
).map((r) => r.grab_id));

export async function listCopies(albumId: string, fresh: boolean) {
  const album = albumOrThrow(albumId);
  const candidates = await candidatesFor(album, fresh);
  const grabs = all<GrabRow>("SELECT * FROM grabs WHERE album_id = ? ORDER BY id DESC", albumId);
  const inUse = inUseGrabs(albumId);
  const blocked = new Set(all<{ guid: string }>("SELECT guid FROM blocklist").map((r) => r.guid));
  const choice = qualityChoice();
  const strict = fallbackChoice() === "wait";
  const latestGrab = (guid: string) => grabs.find((g) => g.guid === guid);
  // A copy you chose that the worker hasn't started yet.
  const pending = get<{ guid: string }>("SELECT guid FROM album_pick WHERE album_id = ?", albumId);

  const view = (c: Pick<Candidate, "guid" | "release" | "indexer" | "size" | "format"> & Partial<Candidate>) => {
    const grab = latestGrab(c.guid);
    const status = blocked.has(c.guid) ? "blocked"
      : grab && inUse.has(grab.id) ? "in-use"
      : grab?.status === "importing" ? "importing"
      : grab?.status === "failed" ? "failed"
      : null;
    const picked = pending?.guid === c.guid;
    return {
      id: copyId(c.guid), release: c.release, source: c.indexer ?? null, size: c.size || null,
      chosen: picked || Boolean(grab?.chosen && status !== "failed" && status !== "blocked"),
      format: c.format ?? null, hires: Boolean(c.hires), bitrate: c.bitrate ?? null,
      otherEdition: (c.penalty ?? 0) > 0, preferredKind: isPreferredKind(c, choice),
      status: status ?? (picked ? "importing" as const : null), error: status === "failed" ? grab?.error ?? null : null,
    };
  };

  const copies = candidates.map(view);
  // Copies tried before that the latest search no longer lists (the one in use, say).
  for (const g of grabs) {
    if (candidates.some((c) => c.guid === g.guid) || copies.some((c) => c.id === copyId(g.guid))) continue;
    if (!inUse.has(g.id) && g.status !== "importing" && !blocked.has(g.guid)) continue;
    copies.push(view({ guid: g.guid, release: g.release, indexer: g.indexer, size: g.size ?? 0, format: g.format }));
  }
  // Lodestar's own pick, shown only while nothing is in use or on its way: otherwise the
  // badge would jump to whichever copy it would fall back to next.
  const settled = copies.some((c) => c.status === "in-use" || c.status === "importing");
  const suggested = settled ? undefined : copies.find((c) => !c.status && (!strict || c.preferredKind));
  const searchedAt = get<{ searched_at: number }>("SELECT searched_at FROM album_search WHERE album_id = ?", albumId)?.searched_at ?? null;
  return {
    searchedAt, quality: choice, strict, starred: starredCount(albumId),
    copies: copies.map((c) => ({ ...c, suggested: c === suggested })),
  };
}

// Finds a copy by its short id among the latest search and the copies tried before.
async function findCopy(album: AlbumRow, id: string) {
  const grabs = all<GrabRow>("SELECT * FROM grabs WHERE album_id = ? ORDER BY id DESC", album.id);
  const pool: Array<{ guid: string; release: string }> = [...(await candidatesFor(album)), ...grabs];
  const found = pool.find((c) => copyId(c.guid) === id);
  if (!found) throw new CopyError("That copy isn't listed any more. Search again.", 404);
  return found;
}

// Takes away the copies you're hearing now (all of them, or one), so another can replace them.
export async function letGo(albumId: string, onlyGuid?: string): Promise<number> {
  const inUse = inUseGrabs(albumId);
  let removed = 0;
  for (const grab of all<GrabRow>("SELECT * FROM grabs WHERE album_id = ?", albumId)) {
    if (!inUse.has(grab.id) || (onlyGuid && grab.guid !== onlyGuid)) continue;
    if (grab.dir) await dysk.removeFolder(grab.nzo_id, grab.dir).catch((e) => log.warn(`Couldn't remove ${grab.dir}: ${message(e)}`));
    removed += Number(run("DELETE FROM files WHERE grab_id = ?", grab.id).changes);
    run("UPDATE grabs SET status = 'replaced', updated_at = ? WHERE id = ?", now(), grab.id);
  }
  return removed;
}

// Lets go of just these songs' files, because you chose another copy of them. A copy left with
// no songs in use leaves InfiniDysk; one still holding other songs keeps them.
export async function letGoOfSongs(albumId: string, trackIds: string[]): Promise<number> {
  const before = inUseGrabs(albumId);
  const dropped: { path: string; grab: number | null }[] = [];
  for (const id of trackIds) {
    const file = get<{ dysk_path: string | null; grab_id: number | null }>("SELECT dysk_path, grab_id FROM files WHERE track_id = ?", id);
    if (!file) continue;
    run("DELETE FROM files WHERE track_id = ?", id);
    if (file.dysk_path) dropped.push({ path: file.dysk_path, grab: file.grab_id });
  }
  const after = inUseGrabs(albumId);
  for (const grab of all<GrabRow>("SELECT * FROM grabs WHERE album_id = ?", albumId)) {
    if (!before.has(grab.id) || after.has(grab.id)) continue;
    if (grab.dir) await dysk.removeFolder(grab.nzo_id, grab.dir).catch((e) => log.warn(`Couldn't remove ${grab.dir}: ${message(e)}`));
    run("UPDATE grabs SET status = 'replaced', updated_at = ? WHERE id = ?", now(), grab.id);
  }
  // Songs taken out of a copy that's still in use: just those files go.
  for (const file of dropped) {
    if (file.grab === null || !after.has(file.grab)) continue;
    const parent = file.path.slice(0, file.path.lastIndexOf("/"));
    const entry = (await dysk.listDir(parent).catch(() => [])).find((e) => e.path === file.path);
    if (entry?.item_id) await dysk.removeItem(entry.item_id).catch((e) => log.warn(`Couldn't remove ${file.path}: ${message(e)}`));
  }
  return dropped.length;
}

const clearWaiting = (albumId: string) => run("UPDATE album_search SET next_try_at = NULL, note = NULL WHERE album_id = ?", albumId);
const kick = () => void tick().catch((e) => log.warn(`Worker: ${message(e)}`));

export async function useCopy(albumId: string, id: string) {
  const album = albumOrThrow(albumId);
  if (!starredCount(albumId)) throw new CopyError("Star the songs you want from this album first", 409);
  const copy = await findCopy(album, id);
  run("DELETE FROM blocklist WHERE guid = ?", copy.guid);
  // The pick is recorded first, so the worker can't start some other copy meanwhile.
  run(`INSERT INTO album_pick (album_id, guid, chosen_at) VALUES (?, ?, ?)
       ON CONFLICT(album_id) DO UPDATE SET guid = excluded.guid, chosen_at = excluded.chosen_at`, albumId, copy.guid, now());
  clearWaiting(albumId);
  const removed = await letGo(albumId);
  note(albumId, "info", `You chose "${copy.release}"${removed ? `; the previous copy was let go` : ""}`);
  kick();
}

export async function blockCopy(albumId: string, id: string) {
  const album = albumOrThrow(albumId);
  const copy = await findCopy(album, id);
  run(`INSERT INTO blocklist (guid, album_id, release, blocked_at) VALUES (?, ?, ?, ?) ON CONFLICT(guid) DO NOTHING`,
    copy.guid, albumId, copy.release, now());
  run("DELETE FROM album_pick WHERE album_id = ? AND guid = ?", albumId, copy.guid);
  const removed = await letGo(albumId, copy.guid);
  if (removed) clearWaiting(albumId);
  note(albumId, "warn", `Blocked "${copy.release}"${removed ? "; looking for another copy" : ""}`);
  kick();
}

export async function unblockCopy(albumId: string, id: string) {
  const album = albumOrThrow(albumId);
  const copy = await findCopy(album, id);
  run("DELETE FROM blocklist WHERE guid = ?", copy.guid);
  note(albumId, "info", `Unblocked "${copy.release}"`);
}

// "Look again now" when nothing was found: forget the wait and search afresh.
export async function lookAgain(albumId: string) {
  const album = albumOrThrow(albumId);
  clearWaiting(albumId);
  await candidatesFor(album, true);
  kick();
}

// Whether a copy that failed could work on another go. One that was turned away for its format
// could, if you've since said the next best will do. An NZB you uploaded isn't kept, so it can't.
export function copyAgain(grab: GrabRow): boolean {
  if (!grab.url) return false;
  const reason = explain(grab.error);
  return reason.kind === "wrong-format" ? fallbackChoice() === "next-best" : reason.again;
}

// "Try again" for an album whose copies failed: a fresh search, and another go at the copies
// that could work this time. "Look again" alone leaves a failed copy be for a week.
export function retryAlbum(albumId: string) {
  albumOrThrow(albumId);
  if (!starredCount(albumId)) throw new CopyError("You've unstarred that album since", 409);
  const seen = new Set<string>();
  for (const grab of all<GrabRow>("SELECT * FROM grabs WHERE album_id = ? ORDER BY id DESC", albumId)) {
    if (seen.has(grab.guid)) continue;
    seen.add(grab.guid);
    if (grab.status === "failed" && copyAgain(grab))
      run("UPDATE grabs SET retry = 1 WHERE album_id = ? AND guid = ? AND status = 'failed'", albumId, grab.guid);
  }
  // The saved search counts as old, so the worker searches again before it picks.
  run("UPDATE album_search SET next_try_at = NULL, note = NULL, searched_at = 0 WHERE album_id = ?", albumId);
  note(albumId, "info", "You asked to try again");
  kick();
}

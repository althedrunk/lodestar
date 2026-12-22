// The Health tab on the Import page: which copies failed in the last 30 days, why in plain
// words, what became of each album since, and another go.
//
// Failures come from two places: copies Lodestar tried for your stars (grabs) and NZBs you
// brought in yourself (imports). An album only counts as stuck while a starred song of it has no
// file; when another copy has worked since, its failures are listed as sorted.
import { copyAgain, retryAlbum } from "./copies.ts";
import { all, get, now, type AlbumRow, type GrabRow } from "./db.ts";
import { failedImports, recentlyAdded, retryImport, workingImports } from "./imports.ts";
import { explain, type Reason, type ReasonKind } from "./reasons.ts";
import { albumStage } from "./worker.ts";

export { retryAlbum, retryImport };

const SINCE_MS = 30 * 24 * 3600 * 1000;

interface FailedCopy { id: number; release: string; source: string | null; at: number; reason: Reason; technical: string | null; again: boolean }

// Songs you've starred that have no file, per album. Ones with a file waiting for your yes or no
// are asked about on the Music tab instead.
const songsMissing = () => new Map(all<{ album_id: string; n: number }>(
  `SELECT t.album_id, COUNT(*) AS n FROM stars s
     JOIN tracks t ON t.id = s.track_id
     LEFT JOIN files f ON f.track_id = s.track_id
   WHERE s.removed_at IS NULL AND f.track_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM lookalikes l WHERE l.track_id = s.track_id)
   GROUP BY t.album_id`).map((r) => [r.album_id, r.n]));

export function importHealth() {
  const since = now() - SINCE_MS;
  // A loose NZB taken in for an album leaves a grab too; its import already tells that story.
  const grabs = all<GrabRow>("SELECT * FROM grabs WHERE created_at > ? AND guid NOT LIKE 'infinidysk:%' ORDER BY id DESC", since);
  const missing = songsMissing();

  // Each copy as it last went: one that failed and then worked, or is being tried now, is no failure.
  const latest = new Map<string, GrabRow>();
  for (const g of grabs) { const key = `${g.album_id}|${g.guid}`; if (!latest.has(key)) latest.set(key, g); }
  const byAlbum = new Map<string, FailedCopy[]>();
  for (const g of latest.values()) {
    if (g.status !== "failed") continue;
    const list = byAlbum.get(g.album_id) ?? [];
    list.push({ id: g.id, release: g.release, source: g.indexer, at: g.updated_at, reason: explain(g.error), technical: g.error, again: copyAgain(g) });
    byAlbum.set(g.album_id, list);
  }

  const stuck = [], trying = [], sorted = [];
  for (const [albumId, copies] of byAlbum) {
    const album = get<AlbumRow>("SELECT * FROM albums WHERE id = ?", albumId);
    const base = {
      album: { id: albumId, title: album?.title ?? "", artist: album?.artist_name ?? "", cover: album?.cover ?? null },
      copies, at: Math.max(...copies.map((c) => c.at)),
    };
    const songs = missing.get(albumId) ?? 0;
    if (!songs) {
      const plays = Boolean(get("SELECT 1 FROM files f JOIN tracks t ON t.id = f.track_id WHERE t.album_id = ? LIMIT 1", albumId));
      sorted.push({ ...base, plays });
      continue;
    }
    const search = get<{ next_try_at: number | null; note: string | null }>("SELECT next_try_at, note FROM album_search WHERE album_id = ?", albumId);
    if (search?.next_try_at && search.next_try_at > now()) stuck.push({ ...base, songs, note: search.note, retryAt: search.next_try_at });
    else trying.push({ ...base, songs, stage: albumStage(albumId) ?? { stage: "waiting" as const, since: now() } });
  }
  const newest = (a: { at: number }, b: { at: number }) => b.at - a.at;

  const imports = failedImports();
  const failures = [
    ...[...byAlbum.values()].flat().map((c) => c.reason),
    ...imports.filter((i) => i.at > since).map((i) => i.reason!),
  ];
  const tally = new Map<ReasonKind, { kind: ReasonKind; title: string; count: number }>();
  for (const r of failures) {
    // Which format it turned out to be doesn't matter for the count.
    const row = tally.get(r.kind) ?? { kind: r.kind, title: r.kind === "wrong-format" ? "It wasn't the quality you asked for" : r.title, count: 0 };
    row.count++;
    tally.set(r.kind, row);
  }
  const worked = get<{ n: number }>("SELECT COUNT(*) AS n FROM grabs WHERE created_at > ? AND status IN ('done', 'replaced')", since)?.n ?? 0;
  // Starred, but no copy has turned up to fail: that's the Missing tab's story.
  const unfound = [...missing.keys()].filter((id) => !byAlbum.has(id)).length;

  return {
    stuck: stuck.sort(newest), trying: trying.sort(newest), sorted: sorted.sort(newest),
    imports, working: workingImports(), added: recentlyAdded(),
    worked, failed: failures.length, unfound,
    reasons: [...tally.values()].sort((a, b) => b.count - a.count),
  };
}

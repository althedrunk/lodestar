// The Missing tab in Your stars: every starred song that isn't playable yet, one card per album,
// with why it's missing and the ways to fix it right there, so you can work down the list.
import { useCallback, useEffect, useState } from "react";
import { api, type Activity, type Lookalike, type Track } from "./api.ts";
import { stageLine } from "./activity.tsx";
import { Cover, TrackList } from "./components.tsx";
import { CopiesSheet } from "./copies.tsx";
import { friendlyNote, plural, untilText } from "./format.ts";
import * as I from "./icons.tsx";
import { refreshLibrary } from "./library.ts";
import { Link, albumPath } from "./router.tsx";
import { toast } from "./toast.ts";
import { ArtistLink } from "./names.tsx";

type Working = Activity["working"][number];
interface Group { albumId: string; title: string; artist: string; cover: string | null; tracks: Track[]; latest: number }

// Songs that can't play yet, grouped by album, newest star first.
export function missingGroups(starred: Track[]): Group[] {
  const groups = new Map<string, Group>();
  for (const t of starred) {
    if (t.state === "ready") continue;
    const g = groups.get(t.albumId) ?? { albumId: t.albumId, title: t.album ?? "", artist: t.artist, cover: t.cover, tracks: [], latest: 0 };
    g.tracks.push(t);
    g.latest = Math.max(g.latest, t.starredAt ?? 0);
    groups.set(t.albumId, g);
  }
  for (const g of groups.values()) g.tracks.sort((a, b) => a.disc - b.disc || a.number - b.number);
  return [...groups.values()].sort((a, b) => b.latest - a.latest);
}

// What's holding an album up, in the order you'd want to deal with them.
type Why =
  | { kind: "check"; count: number }
  | { kind: "later"; note: string | null; retryAt: number }
  | { kind: "busy"; work: Working }
  | { kind: "queued" };
const rank: Record<Why["kind"], number> = { check: 0, later: 1, busy: 2, queued: 3 };

function why(albumId: string, work: Working | undefined, lookalikes: Lookalike[]): Why {
  const check = lookalikes.filter((l) => l.album.id === albumId).length;
  if (check) return { kind: "check", count: check };
  if (work?.later) return { kind: "later", note: work.later.note, retryAt: work.later.retryAt };
  if (work?.stage) return { kind: "busy", work };
  return { kind: "queued" };
}

export function MissingList({ starred }: { starred: Track[] }) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [lookalikes, setLookalikes] = useState<Lookalike[]>([]);
  const [copies, setCopies] = useState<Group | null>(null);
  const [looking, setLooking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, i] = await Promise.all([api.activity(), api.imports()]);
      setActivity(a);
      setLookalikes(i.lookalikes ?? []);
    } catch { /* keep what we had; the next refresh tries again */ }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [load]);

  const groups = missingGroups(starred)
    .map((g) => ({ ...g, why: why(g.albumId, activity?.working.find((w) => w.albumId === g.albumId), lookalikes) }))
    .sort((a, b) => rank[a.why.kind] - rank[b.why.kind] || b.latest - a.latest);

  const lookAgain = async (g: Group) => {
    setLooking(g.albumId);
    try { await api.lookAgain(g.albumId); toast(`Looking again for ${g.title}`); await Promise.all([load(), refreshLibrary()]); }
    catch (e) { toast((e as Error).message); }
    finally { setLooking(null); }
  };

  if (!groups.length) {
    return <p className="activity-quiet missing-none"><I.Mark size={16} /> Nothing missing. Every song you've starred is ready to play.</p>;
  }

  const songs = groups.reduce((n, g) => n + g.tracks.length, 0);
  const stuck = groups.filter((g) => g.why.kind === "check" || g.why.kind === "later").length;

  return (
    <div className="missing">
      <p className="missing-intro">
        {plural(songs, "song")} from {plural(groups.length, "album")} can't play yet
        {stuck ? `. ${stuck === 1 ? "1 needs" : `${stuck} need`} a hand; the rest Lodestar is still working on.` : ", and Lodestar is working on all of them."}
        {" "}Have the files yourself? Add them on the <Link to="/import">Import page</Link>.
      </p>
      {groups.map((g) => (
        <article key={g.albumId} className={`missing-card ${g.why.kind}`}>
          <header className="missing-top">
            <div className="missing-album stretch-box">
              <Cover src={g.cover} size={120} />
              <span>
                <Link to={albumPath(g.albumId)} className="stretch"><strong>{g.title}</strong></Link>
                <span><ArtistLink id={g.tracks[0]?.artistId} name={g.artist} /> · {plural(g.tracks.length, "song")} missing</span>
              </span>
            </div>
            <Link to={albumPath(g.albumId)} className="icon round" aria-label={`Open ${g.title}`}><I.Forward size={16} /></Link>
          </header>

          <div className="missing-why">
            {g.why.kind === "check" && (
              <>
                <p><strong>Needs you.</strong> {g.why.count === 1 ? "A file that may be this song is" : `${g.why.count} files that may be these songs are`} waiting for a yes or no.</p>
                <div className="waiting-actions"><Link to="/import" className="ghost small button-link">Check on the Import page</Link></div>
              </>
            )}
            {g.why.kind === "later" && (
              <>
                <p><strong>Not found.</strong> {friendlyNote(g.why.note)}. Lodestar looks again {untilText(g.why.retryAt)}.</p>
                <div className="waiting-actions">
                  <button type="button" className="ghost small" disabled={looking === g.albumId} onClick={() => void lookAgain(g)}>
                    {looking === g.albumId ? "Looking…" : "Look again now"}
                  </button>
                  <button type="button" className="text-button" onClick={() => setCopies(g)}>Choose a copy yourself</button>
                  {g.why.note?.endsWith("failed") && <Link to="/import/health" className="text-button">See why they failed</Link>}
                </div>
              </>
            )}
            {g.why.kind === "busy" && g.why.work.stage && (
              <>
                <p className="missing-busy"><span className="pulse" aria-hidden />{stageLine(g.why.work.stage)}{g.why.work.tried > 0 ? ` (try ${g.why.work.tried + 1})` : ""}.</p>
                <div className="waiting-actions"><button type="button" className="text-button" onClick={() => setCopies(g)}>Choose a copy yourself</button></div>
              </>
            )}
            {g.why.kind === "queued" && <p className="missing-busy"><span className="pulse" aria-hidden />Waiting its turn.</p>}
          </div>

          <TrackList tracks={g.tracks} numbered={false} />
        </article>
      ))}
      {copies && (
        <CopiesSheet albumId={copies.albumId} title={copies.title} artist={copies.artist}
          onClose={() => setCopies(null)} onChanged={() => { void load(); void refreshLibrary(); }} />
      )}
    </div>
  );
}

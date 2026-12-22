// Import cards: NZBs added straight to InfiniDysk, or uploaded without an album. Lodestar works
// out which album each is; when it isn't sure, you say. Shown on the Import page.
import { useState, type FormEvent } from "react";
import { api, type Import, type ImportSong, type ImportSuggestion, type Lookalike, type SearchAlbum } from "./api.ts";
import { duration } from "./format.ts";
import { Cover } from "./components.tsx";
import * as I from "./icons.tsx";
import { refreshLibrary } from "./library.ts";
import { Link, albumPath } from "./router.tsx";
import { toast } from "./toast.ts";
import { AlbumLink, ArtistLink } from "./names.tsx";

// The server words its notes for one import; a card for several says them in the plural.
const plural = (note: string | null) => note
  ?.replace("Not sure which album this is", "Not sure which album these are")
  .replace("Couldn't tell which album this is", "Couldn't tell which album these are")
  .replace("You already have its songs", "You already have their songs")
  .replace("Use it instead, or remove it.", "Use them instead, or remove them.") ?? null;

type Option = ImportSuggestion | (SearchAlbum & { matched?: undefined });
const optionId = (s: Option) => ("albumId" in s ? s.albumId : s.id);

// One album it might be. Tick it, then confirm below: a stray click never adds anything.
function Choice({ s, on, busy, onTick, many = false }: { s: Option; on: boolean; busy: boolean; onTick: () => void; many?: boolean }) {
  // For a card covering several imports, one import's file count would mislead.
  const fits = "files" in s && !many ? `${s.matched} of ${s.files} files match` : null;
  return (
    <li>
      <button type="button" role="radio" aria-checked={on} className={`choice ${on ? "on" : ""}`} disabled={busy} onClick={onTick}>
        <Cover src={s.cover} size={120} />
        <span className="job-text">
          <strong>{s.title}</strong>
          <span>{"files" in s ? [s.artist, s.year, fits].filter(Boolean).join(" · ") : s.artist}</span>
        </span>
        <span className="tick" aria-hidden>{on && <I.Tick />}</span>
      </button>
    </li>
  );
}

const songCount = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

// An album import holding some songs you've starred and some you haven't: tick the ones to
// keep. Your stars come ticked; the rest of the release leaves InfiniDysk once you add them.
function SongPicker({ item, busy, onAdd }: { item: Import & { album: NonNullable<Import["album"]>; songs: ImportSong[] }; busy: boolean; onAdd: (tracks: string[]) => void }) {
  const songs = item.songs;
  const [on, setOn] = useState(() => new Set(songs.filter((s) => s.starred).map((s) => s.id)));
  const discs = new Set(songs.map((s) => s.disc)).size > 1;
  const toggle = (id: string) => setOn((set) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <div className="song-pick">
      <div className="song-pick-album">
        <Cover src={item.album.cover} size={120} />
        <span className="job-text"><strong><AlbumLink id={item.album.id} title={item.album.title} /></strong><span><ArtistLink name={item.album.artist} /> · {songCount(songs.length)} in it</span></span>
      </div>
      <div className="song-pick-bar">
        <span>{on.size} of {songs.length} chosen</span>
        <span className="song-pick-all">
          <button type="button" className="text-button" disabled={busy || on.size === songs.length} onClick={() => setOn(new Set(songs.map((s) => s.id)))}>Select all</button>
          <button type="button" className="text-button" disabled={busy || on.size === 0} onClick={() => setOn(new Set())}>Select none</button>
        </span>
      </div>
      <ol className="song-pick-list" aria-label="Songs to keep">
        {songs.map((s) => (
          <li key={s.id}>
            <button type="button" role="checkbox" aria-checked={on.has(s.id)} className={`song-row ${on.has(s.id) ? "on" : ""}`} disabled={busy} onClick={() => toggle(s.id)}>
              <span className="song-box" aria-hidden>{on.has(s.id) && <I.Tick size={12} />}</span>
              <span className="song-num">{discs ? `${s.disc}.` : ""}{s.number}</span>
              <span className="song-title">{s.title}</span>
              {s.have ? <em>You have it</em> : s.starred ? <em className="starred">Starred</em> : null}
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="add-picked" disabled={busy || on.size === 0} onClick={() => onAdd([...on])}>
        {on.size ? `Add ${songCount(on.size)}` : "Choose the songs to add"}
      </button>
    </div>
  );
}

// Imports asking the same thing share one card: same suggestions, or the same problem.
export function sameQuestion(items: Import[]): Import[][] {
  const groups = new Map<string, Import[]>();
  for (const i of items) {
    const key = i.status === "needs-you"
      ? `n:${i.suggestions.map((s) => s.albumId).sort().join(",")}:${i.album?.id ?? ""}`
      : `f:${i.note ?? ""}`;
    // No guesses at all: "Artist - Album - Song" names from one album still belong together.
    const parts = i.name.split(/\s+-\s+/);
    if (i.songs?.length) { groups.set(`solo:${i.id}`, [i]); continue; }
    const empty = i.status === "needs-you" && !i.suggestions.length && !i.album;
    const at = empty ? (parts.length >= 3 ? `s:${parts.slice(0, 2).join(" - ").toLowerCase()}` : `solo:${i.id}`) : key;
    groups.set(at, [...(groups.get(at) ?? []), i]);
  }
  return [...groups.values()];
}

// Several imports with the same question (one-song NZBs from one album, say) share a card, and
// one answer covers them all.
export function ImportCard({ items, onChanged, onRetried }: { items: Import[]; onChanged: () => void; onRetried?: (id: string) => void }) {
  const item = items[0];
  const many = items.length > 1;
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [showNames, setShowNames] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchAlbum[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [picked, setPicked] = useState<{ id: string; title: string } | null>(null);
  const [otherAlbum, setOtherAlbum] = useState(false);

  async function act(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await work(); toast(done); onChanged(); void refreshLibrary().catch(() => {}); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  }
  // One after another, so the songs from each land in turn and a failure names its NZB.
  async function each(work: (id: string) => Promise<unknown>, verb: string) {
    const problems: string[] = [];
    for (const [n, i] of items.entries()) {
      if (many) setProgress(`${verb} ${n + 1} of ${items.length}`);
      try { await work(i.id); } catch (e) { problems.push(many ? `${i.name}: ${(e as Error).message}` : (e as Error).message); }
    }
    setProgress(null);
    if (problems.length) throw new Error(problems.length > 1 ? `${problems[0]} (and ${problems.length - 1} more)` : problems[0]);
  }
  const pick = (albumId: string) => void act(() => each((id) => api.adoptImport(id, albumId), "Adding"), many ? "Added to your stars" : "Adding it to your stars");

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    try { setResults((await api.search(query.trim())).albums.slice(0, 5)); } catch { toast("Couldn't search just now"); }
  }

  const choice = (s: Option) => {
    const id = optionId(s);
    const on = picked?.id === id;
    return <Choice key={id} s={s} on={on} busy={busy} many={many} onTick={() => setPicked(on ? null : { id, title: s.title })} />;
  };
  const working = item.status === "importing" || item.status === "checking";
  return (
    <article className={`job import ${item.status}`}>
      {many ? (
        <>
          <p className="copy-name group">
            <strong>{items.length} NZBs</strong>
            <button type="button" className="text-button inline" aria-expanded={showNames} onClick={() => setShowNames(!showNames)}>{showNames ? "Hide names" : "Show names"}</button>
          </p>
          {showNames && <ul className="recent-names">{items.map((i) => <li key={i.id}><code>{i.name}</code></li>)}</ul>}
        </>
      ) : <code className="copy-name">{item.name}</code>}
      {working && (
        <p className="job-line"><span className="pulse" aria-hidden />
          {item.status === "importing" ? "Importing in InfiniDysk" : "Working out which album this is"}</p>
      )}
      {item.status === "adopted" && (
        <p className="job-line ok">{item.note}{item.album && <> · <Link to={albumPath(item.album.id)}>Open</Link></>}</p>
      )}
      {item.status === "needs-you" && item.note && <p className="job-line">{many ? plural(item.note) : item.note}</p>}
      {item.status === "failed" && item.reason && (
        <div className="import-reason">
          <p><strong>{item.reason.title}</strong></p>
          <p>{item.reason.detail}</p>
          {item.note && <details><summary>Technical details</summary><p>{item.note}</p></details>}
        </div>
      )}

      {item.status === "needs-you" && item.songs?.length && item.album && !otherAlbum ? (
        <>
          <SongPicker item={{ ...item, album: item.album, songs: item.songs }} busy={busy}
            onAdd={(tracks) => void act(() => api.adoptImport(item.id, item.album!.id, tracks), `Adding ${songCount(tracks.length)}`)} />
          <button type="button" className="text-button" onClick={() => setOtherAlbum(true)}>It's a different album</button>
        </>
      ) : item.status === "needs-you" && (
        <>
          {item.suggestions.length > 0 && (
            <ol className="choices" role="radiogroup" aria-label="Which album is it?">{item.suggestions.map(choice)}</ol>
          )}
          <form className="import-search" onSubmit={(e) => void search(e)}>
            <input type="search" placeholder="Find the album" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find the album" />
            <button type="submit" className="ghost small">Search</button>
          </form>
          {results && (results.length
            ? <ol className="choices" role="radiogroup" aria-label="Search results">{results.map(choice)}</ol>
            : <p className="activity-quiet">No albums found.</p>)}
          {picked && (
            <button type="button" className="add-picked" disabled={busy} onClick={() => pick(picked.id)}>
              {progress ?? `Add songs from ${picked.title}`}
            </button>
          )}
        </>
      )}

      {(item.status === "needs-you" || item.status === "failed") && (
        confirmRemove ? (
          <div className="copy-confirm">
            <span>{many ? `Remove all ${items.length} from InfiniDysk?` : "Remove it from InfiniDysk?"} This can't be undone.</span>
            <div className="copy-actions">
              <button type="button" className="ghost small lit" disabled={busy} onClick={() => void act(() => each((id) => api.removeImport(id), "Removing"), "Removed")}>{progress ?? "Remove"}</button>
              <button type="button" className="ghost small" onClick={() => setConfirmRemove(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="copy-actions">
            {item.status === "failed" && (
              <button type="button" className="ghost small lit" disabled={busy}
                onClick={() => void act(() => each(async (id) => { onRetried?.((await api.retryImport(id)).id); }, "Trying"), "Trying again")}>
                {progress ?? (many ? "Try all again" : "Try again")}
              </button>
            )}
            <button type="button" className="ghost small quiet" disabled={busy} onClick={() => void act(() => each((id) => api.ignoreImport(id), "Ignoring"), "Ignored")}>{many ? "Ignore all" : "Ignore"}</button>
            <button type="button" className="ghost small quiet" disabled={busy} onClick={() => setConfirmRemove(true)}>Remove from InfiniDysk</button>
          </div>
        )
      )}
    </article>
  );
}

// A file that runs the same length as a starred song still waiting for one, but whose name
// doesn't match it (catalogues sometimes spell a song differently). You say whether it's the song.
export function LookalikeCard({ item, onChanged }: { item: Lookalike; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  async function answer(yes: boolean) {
    setBusy(true);
    try {
      if (yes) {
        const done = await api.lookalikeYes(item.id);
        toast(done.already ? `${done.title} already had a file` : `${done.title} is ready to play`);
      } else {
        await api.lookalikeNo(item.id);
        toast("Let it go. Lodestar will keep looking for the song.");
      }
      onChanged();
      void refreshLibrary().catch(() => {});
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  }
  const off = item.file.durationS != null && item.song.durationS != null ? Math.abs(item.file.durationS - item.song.durationS) : null;
  return (
    <article className="job import lookalike">
      {item.release && <code className="copy-name">{item.release}</code>}
      <p className="job-line">Does this file belong to your song? It runs the same length, but the names don't match.</p>
      <div className="pairing">
        <div className="pair-side">
          <span className="pair-label">The file</span>
          <strong title={item.file.name}>{item.file.title}</strong>
          <span>{[duration(item.file.durationS), item.file.format?.toUpperCase()].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="pair-side">
          <span className="pair-label">Your song</span>
          <div className="pair-song">
            <Cover src={item.album.cover} size={120} />
            <span className="job-text">
              <strong>{item.song.title}</strong>
              <span><AlbumLink id={item.album.id} title={item.album.title} /> · <ArtistLink name={item.album.artist} /> · {duration(item.song.durationS)}</span>
            </span>
          </div>
        </div>
      </div>
      {off != null && <p className="pair-note">{off === 0 ? "Exactly the same length." : `${off} ${off === 1 ? "second" : "seconds"} apart.`}</p>}
      <div className="copy-actions">
        <button type="button" className="add-picked" disabled={busy} onClick={() => void answer(true)}>Yes, that's it</button>
        <button type="button" className="ghost small quiet" disabled={busy} onClick={() => void answer(false)}>No, let it go</button>
      </div>
    </article>
  );
}

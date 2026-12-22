// One playlist: play it, put its songs in order by the handle, and add more from your stars.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Playlist, Track } from "../api.ts";
import { Cover, Loading, PlayButton, TrackList } from "../components.tsx";
import { coverAt, longDuration, plural } from "../format.ts";
import { useTitle } from "../hooks.ts";
import { Close, Grip, Plus, Search, Shuffle, Tick } from "../icons.tsx";
import { useLibrary } from "../library.ts";
import { playTracks } from "../player.ts";
import { addSongs, askName, deletePlaylist, removeSong, reorder, songsOf, usePlaylists } from "../playlists.ts";
import { PlaylistCover } from "../playlistui.tsx";
import { Link, navigate, playlistPath, useLocation } from "../router.tsx";
import { matches, searchWords } from "../stars.ts";

function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function PlaylistPage({ id }: { id: number }) {
  const { loaded, playlists } = usePlaylists();
  const library = useLibrary();
  const adding = useLocation().searchParams.get("add") === "1";
  const playlist = playlists.find((p) => p.id === id);
  useTitle(playlist?.name);
  const rows = useRef<HTMLOListElement>(null);
  // While a song is being dragged, the order on screen is this one.
  const [drag, showDrag] = useState<{ id: string; order: string[] } | null>(null);
  // Kept beside it too, so letting go right after a move sees that move.
  const now = useRef(drag);
  const setDrag = (next: typeof drag) => { now.current = next; showDrag(next); };
  const setAdding = useCallback((on: boolean) => navigate(playlistPath(id) + (on ? "?add=1" : ""), { replace: true }), [id]);
  const stopAdding = useCallback(() => setAdding(false), [setAdding]);

  if (!loaded || !library.loaded) return <Loading />;
  if (!playlist) return (
    <div className="page">
      <h1 className="page-title">No such playlist</h1>
      <p className="lede">It may have been deleted. <Link to="/library?show=playlists">See your playlists</Link>.</p>
    </div>
  );

  const saved = songsOf(playlist, library);
  const songs = drag ? drag.order.flatMap((t) => saved.find((s) => s.id === t) ?? []) : saved;
  const ready = songs.filter((t) => t.state === "ready");
  const order = songs.map((t) => t.id);

  // The row swaps with a neighbour once the pointer passes its middle.
  function follow(y: number) {
    const d = now.current;
    const box = rows.current;
    if (!d || !box) return;
    const i = d.order.indexOf(d.id);
    const middle = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    if (i > 0 && y < middle(box.children[i - 1])) setDrag({ ...d, order: moved(d.order, i, i - 1) });
    else if (i < d.order.length - 1 && y > middle(box.children[i + 1])) setDrag({ ...d, order: moved(d.order, i, i + 1) });
    // Near the top or bottom of the window, the page moves along too.
    if (y < 90) window.scrollBy(0, -12); else if (y > innerHeight - 190) window.scrollBy(0, 12);
  }
  // The whole window is listened to, not the handle: moving a row in the page would let go of it.
  function pickUp(trackId: string) {
    setDrag({ id: trackId, order });
    const move = (e: PointerEvent) => follow(e.clientY);
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", cancel);
      const d = now.current;
      setDrag(null);
      if (keep && d && d.order.join() !== order.join()) reorder(id, d.order);
    };
    const drop = () => end(true);
    const cancel = () => end(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", cancel);
  }

  return (
    <div className="page playlist-page">
      <div className="page-glow" style={{ backgroundImage: songs[0]?.cover ? `url(${coverAt(songs[0].cover, 250)})` : undefined }} />
      <header className="pl-head">
        <PlaylistCover songs={saved} size={500} className="pl-cover" />
        <div>
          <span className="kicker">Playlist</span>
          <h1>{playlist.name}</h1>
          <span className="meta">{[plural(songs.length, "song"), longDuration(songs.reduce((s, t) => s + (t.durationS ?? 0), 0)),
            songs.length > ready.length ? `${songs.length - ready.length} not ready yet` : ""].filter(Boolean).join(" · ")}</span>
          <div className="actions">
            {songs.length > 0 && <>
              <PlayButton label={`Play ${playlist.name}`} disabled={!ready.length} onClick={() => playTracks(ready)} />
              <button type="button" className="ghost" disabled={!ready.length} onClick={() => playTracks(ready, undefined, { shuffle: true })}><Shuffle size={16} />Shuffle</button>
            </>}
            <button type="button" className="ghost" onClick={() => setAdding(true)}><Plus size={16} />Add songs</button>
            <button type="button" className="ghost pl-quiet" onClick={() => askName(id, playlist.name)}>Rename</button>
            <button type="button" className="ghost pl-quiet" onClick={() => { navigate("/library?show=playlists", { replace: true }); void deletePlaylist(playlist); }}>Delete</button>
          </div>
        </div>
      </header>
      {!songs.length && <p className="lede pl-lede">Nothing in it yet. Add songs from your stars and they'll play in the order you put them.</p>}
      {songs.length > 0 && (
        <TrackList tracks={songs} showCover showAlbum numbered={false} listRef={rows}
          rowClass={(t) => (drag?.id === t.id ? "dragging" : "")}
          lead={(t, i) => (
            <button type="button" className="grip" aria-label={`Move ${t.title}, now number ${i + 1}. Use the up and down keys.`}
              onPointerDown={(e) => { if (e.button === 0 && !now.current) pickUp(t.id); }}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const to = i + (e.key === "ArrowUp" ? -1 : 1);
                const next = moved(order, i, to);
                if (next === order) return;
                reorder(id, next);
                // Keep hold of the same song, so the keys can be pressed again.
                requestAnimationFrame(() => rows.current?.children[to]?.querySelector<HTMLElement>(".grip")?.focus());
              }}><Grip /></button>
          )}
          tail={(t) => (
            <button type="button" className="icon pl-out" aria-label={`Take ${t.title} out of this playlist`} title="Take out of this playlist"
              onClick={() => removeSong(id, t, true)}><Close size={16} /></button>
          )} />
      )}
      {adding && <AddSongs playlist={playlist} onClose={stopAdding} />}
    </div>
  );
}

const SHOWN = 150;

// Your stars in a panel at the side: tick songs in and out of the playlist.
function AddSongs({ playlist, onClose }: { playlist: Playlist; onClose: () => void }) {
  const library = useLibrary();
  const [query, setQuery] = useState("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const words = searchWords(query);
  const found = library.tracks.filter((t) => library.starred.has(t.id) && matches(t, words));
  const inIt = new Set(playlist.trackIds);
  const toggle = (t: Track) => (inIt.has(t.id) ? removeSong(playlist.id, t) : void addSongs(playlist.id, [t.id]));
  // Drawn on <body>: inside the page, its slide-in animation would pin the panel to the page.
  return createPortal(
    <div className="activity-layer" onClick={onClose}>
      <aside className="activity" role="dialog" aria-label={`Add songs to ${playlist.name}`} onClick={(event) => event.stopPropagation()}>
        <header className="activity-head">
          <div><h2>Add songs</h2><p>{playlist.name} · {plural(playlist.trackIds.length, "song")}</p></div>
          <button type="button" className="ghost small" onClick={onClose}>Done</button>
        </header>
        <div className="activity-body">
          <label className="library-search pl-search">
            <Search size={17} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your stars" aria-label="Search your stars" autoComplete="off" spellCheck={false} autoFocus />
          </label>
          {!found.length && <p className="activity-quiet">{words.length ? `Nothing in your stars matches “${query.trim()}”.` : "Star some songs first, then add them here."}</p>}
          <div className="pl-rows flat">
            {found.slice(0, SHOWN).map((t) => (
              <button type="button" key={t.id} className={`pl-row ${inIt.has(t.id) ? "on" : ""}`} aria-pressed={inIt.has(t.id)} onClick={() => toggle(t)}>
                <Cover src={t.cover} size={120} />
                <span className="pl-row-text"><strong>{t.title}</strong><span>{[t.artist, t.album].filter(Boolean).join(" · ")}</span></span>
                <span className="pl-tick" aria-hidden>{inIt.has(t.id) && <Tick />}</span>
              </button>
            ))}
          </div>
          {found.length > SHOWN && <p className="activity-quiet">Showing your newest {SHOWN}. Search to find the rest.</p>}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

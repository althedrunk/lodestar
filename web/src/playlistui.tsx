// Playlists on screen: their covers and grid, the Add to a playlist box, and naming one.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Track } from "./api.ts";
import { Cover } from "./components.tsx";
import { longDuration, plural } from "./format.ts";
import * as I from "./icons.tsx";
import { useLibrary } from "./library.ts";
import {
  addSongs, askName, closeAsking, closeNaming, createPlaylist, refreshPlaylists, removeSong, renamePlaylist, songsOf, usePlaylists,
} from "./playlists.ts";
import { Link, navigate, playlistPath } from "./router.tsx";
import { toast } from "./toast.ts";

const MAX_NAME = 80;

// Four of its albums together, or one when it hasn't four yet.
export function PlaylistCover({ songs, size, className = "" }: { songs: Track[]; size: 120 | 500 | 1000; className?: string }) {
  const covers = [...new Set(songs.map((t) => t.cover).filter((c): c is string => Boolean(c)))];
  if (covers.length < 4) return covers.length ? <Cover src={covers[0]} size={size} className={className} />
    : <span className={`cover empty ${className}`}><I.Playlist size={size === 120 ? 20 : 34} /></span>;
  const part = size === 1000 ? 500 : size === 500 ? 250 : 56;
  return <span className={`cover mosaic ${className}`}>{covers.slice(0, 4).map((c) => <Cover key={c} src={c} size={part} />)}</span>;
}

// The Playlists tab of Your stars.
export function PlaylistGrid() {
  const { loaded, playlists } = usePlaylists();
  const library = useLibrary();
  if (!loaded) return null;
  return (
    <>
      {!playlists.length && <p className="lede pl-lede">Put songs from your stars together in any order you like. Make one here, or use the playlist button on any starred song.</p>}
      <div className="grid">
        <div className="tile">
          <button type="button" className="tile-main pl-new" onClick={() => askName()}>
            <span className="cover empty"><I.Plus size={30} /></span>
            <span className="tile-title">New playlist</span>
          </button>
        </div>
        {playlists.map((p) => {
          const songs = songsOf(p, library);
          return (
            <div className="tile stretch-box" key={p.id}>
              <Link to={playlistPath(p.id)} className="tile-main stretch"><PlaylistCover songs={songs} size={500} /><span className="tile-title">{p.name}</span></Link>
              <span className="tile-sub">{[plural(songs.length, "song"), longDuration(songs.reduce((s, t) => s + (t.durationS ?? 0), 0))].filter(Boolean).join(" · ")}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

function Box({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    // Heard first, so Escape closes this and not the player underneath.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      if (event.key !== "Tab" || !box.current) return;
      const stops = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (document.activeElement === edge || !box.current.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); before?.focus?.(); };
  }, [onClose]);
  return createPortal(
    <div className="pl-layer" onClick={onClose}>
      <div className="pl-box" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <header>
          <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="icon round" aria-label="Close" onClick={onClose}><I.Close /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function NameForm({ start = "", action, onDone }: { start?: string; action: string; onDone: (name: string) => Promise<void> }) {
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  return (
    <form className="pl-form" onSubmit={async (event) => {
      event.preventDefault();
      if (!name.trim() || busy) return;
      setBusy(true);
      try { await onDone(name.trim()); } catch (e) { toast((e as Error).message); setBusy(false); }
    }}>
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_NAME} placeholder="Name it" aria-label="Playlist name" autoFocus autoComplete="off"
        onFocus={(e) => e.target.select()} />
      <button type="submit" className="play-big" disabled={!name.trim() || busy}>{action}</button>
    </form>
  );
}

// Tick the playlists the song belongs in. For several songs (an album), picking one adds those
// it hasn't got.
function AddToBox({ tracks, title }: { tracks: Track[]; title: string }) {
  const { playlists } = usePlaylists();
  const library = useLibrary();
  const [making, setMaking] = useState(playlists.length === 0);
  // Changing one moves it to the front, so keep the order they had when this opened.
  const [order] = useState(() => playlists.map((p) => p.id));
  const shown = [...playlists].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const ids = tracks.map((t) => t.id);
  return (
    <Box title="Add to a playlist" sub={tracks.length > 1 ? `${plural(tracks.length, "song")} from ${title}` : title} onClose={closeAsking}>
      {making
        ? <NameForm action="Create" onDone={async (name) => { await createPlaylist(name, ids); toast(`Added to ${name}`); closeAsking(); }} />
        : <button type="button" className="pl-row" onClick={() => setMaking(true)}><span className="cover empty"><I.Plus /></span><span className="pl-row-text"><strong>New playlist</strong></span></button>}
      <div className="pl-rows">
        {shown.map((p) => {
          const have = ids.filter((id) => p.trackIds.includes(id)).length;
          const all = have === ids.length;
          const songs = songsOf(p, library);
          return (
            <button type="button" key={p.id} className={`pl-row ${all ? "on" : ""}`} aria-pressed={all}
              onClick={() => {
                if (!all) void addSongs(p.id, ids);
                else for (const t of tracks) removeSong(p.id, t);
              }}>
              <PlaylistCover songs={songs} size={120} />
              <span className="pl-row-text"><strong>{p.name}</strong><span>{plural(songs.length, "song")}{have > 0 && !all ? ` · has ${have} of these` : ""}</span></span>
              <span className="pl-tick" aria-hidden>{all && <I.Tick />}</span>
            </button>
          );
        })}
      </div>
    </Box>
  );
}

// Drawn once for the whole site. Also keeps playlists fresh: when your stars change, and when
// you come back to the page after changing them somewhere else.
export function PlaylistDialogs() {
  const { asking, naming } = usePlaylists();
  const library = useLibrary();
  const stars = library.loaded ? library.starred.size : -1;
  useEffect(() => { if (stars >= 0) void refreshPlaylists().catch(() => {}); }, [stars]);
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") void refreshPlaylists().catch(() => {}); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, []);
  return (
    <>
      {asking && <AddToBox tracks={asking.tracks} title={asking.title} />}
      {naming && (
        <Box title={naming.id === null ? "New playlist" : "Rename playlist"} onClose={closeNaming}>
          <NameForm start={naming.name} action={naming.id === null ? "Create" : "Save"} onDone={async (name) => {
            if (naming.id !== null) await renamePlaylist(naming.id, name);
            else navigate(`${playlistPath((await createPlaylist(name)).id)}?add=1`);
            closeNaming();
          }} />
        </Box>
      )}
    </>
  );
}

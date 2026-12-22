// Pieces shared by the pages: covers, star buttons, song lists and tiles.
import { useState, type ReactNode, type Ref } from "react";
import type { Track } from "./api.ts";
import { coverAt, duration } from "./format.ts";
import { AddTo, Bars, Mark, Pause, Play, Star } from "./icons.tsx";
import { setTrackStar, useLibrary, latest } from "./library.ts";
import { currentId, playPreview, playTracks, seek, toggle, usePlayer, type PreviewSong } from "./player.ts";
import { FlacMark } from "./flaccheck.tsx";
import { askPlaylist } from "./playlists.ts";
import { AlbumLink, ArtistLink } from "./names.tsx";
import { Link, albumPath } from "./router.tsx";

export function Cover({ src, size, alt = "", className = "", round = false }:
  { src: string | null | undefined; size: 56 | 120 | 250 | 500 | 1000; alt?: string; className?: string; round?: boolean }) {
  const url = coverAt(src, size);
  // Covers fade in once they arrive; a failed one is retried once, then the star placeholder shows.
  const [state, setState] = useState<{ url: string | null; tries: number; loaded: boolean }>({ url, tries: 0, loaded: false });
  const current = state.url === url ? state : { url, tries: 0, loaded: false };
  const cls = `cover ${round ? "round" : ""} ${className}`;
  if (!url || current.tries > 1) return <span className={`${cls} empty`} role={alt ? "img" : undefined} aria-label={alt || undefined}><Mark size={28} /></span>;
  return (
    <img
      key={`${url}#${current.tries}`}
      className={`${cls} ${current.loaded ? "loaded" : "loading"}`}
      src={current.tries ? `${url}?retry=${current.tries}` : url}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={() => setState({ ...current, loaded: true })}
      onError={() => setState({ ...current, tries: current.tries + 1 })}
    />
  );
}

export function StarButton({ starred, onToggle, label, size = 18 }: { starred: boolean; onToggle: () => void; label: string; size?: number }) {
  // A small burst when you add a star; nothing when lists simply show stars you already have.
  const [pop, setPop] = useState(false);
  return (
    <button
      type="button"
      className={`icon star ${starred ? "on" : ""} ${pop ? "pop" : ""}`}
      onAnimationEnd={() => setPop(false)}
      aria-pressed={starred}
      aria-label={starred ? `Remove ${label} from your stars` : `Add ${label} to your stars`}
      title={starred ? "In your stars" : "Add to your stars"}
      onClick={(event) => { event.stopPropagation(); if (!starred) setPop(true); onToggle(); }}
    >
      <Star size={size} filled={starred} />
    </button>
  );
}

// What a starred song that isn't playable yet is waiting on, in a few words.
export function statusNote(track: Track): string {
  if (!track.starred) return "";
  if (track.state === "not-found") return "Not available yet";
  if (track.state !== "finding") return "";
  const s = track.stage;
  if (!s) return "Getting ready";
  const kind = s.format === "flac" ? (s.hires ? "Hi-Res" : "Lossless") : s.format === "mp3" || s.format === "m4a" ? "High quality" : "";
  switch (s.stage) {
    case "setup": return "Waiting for setup";
    case "waiting": return "Waiting its turn";
    case "paused": return "Trying again shortly";
    case "searching": return "Searching";
    case "found": return kind ? `Found · ${kind}` : "Found";
    case "importing": return s.progress && s.progress > 0 && s.progress < 100 ? `Importing · ${Math.round(s.progress)}%` : "Importing";
    case "checking": return "Checking songs";
    case "retrying": return "Trying another copy";
  }
}

export function StatusNote({ track }: { track: Track }) {
  const text = statusNote(track);
  if (!text) return <span className="note" />;
  const busy = track.state === "finding";
  return <span className={`note ${busy ? "busy" : ""}`} key={text} title={text}>{busy && <i className="pulse" aria-hidden />}{text}</span>;
}

export function AddToButton({ track, className = "" }: { track: Track; className?: string }) {
  return (
    <button type="button" className={`icon add-to ${className}`} aria-label={`Add ${track.title} to a playlist`} title="Add to a playlist"
      onClick={(event) => { event.stopPropagation(); askPlaylist([track], track.title); }}>
      <AddTo />
    </button>
  );
}

// An album's song, as the player wants it for a preview.
export const previewOf = (t: Track): PreviewSong =>
  ({ id: t.id, title: t.title, artist: t.artist, artistId: t.artistId, albumId: t.albumId, albumTitle: t.album, cover: t.cover });

// A list of songs. Ready songs play from where you click; the rest show where they are, and
// with `previews` they play 30 seconds instead.
// lead and tail add a handle and a button to each row (a playlist's own page); without a tail,
// songs in your stars offer to go in a playlist.
export function TrackList({ tracks, showCover = false, showAlbum = false, numbered = true, previews = false, context, albumArtist, listRef, lead, tail, rowClass }:
  { tracks: Track[]; showCover?: boolean; showAlbum?: boolean; numbered?: boolean; previews?: boolean; context?: Track[]; albumArtist?: string;
    listRef?: Ref<HTMLOListElement>; lead?: (track: Track, index: number) => ReactNode; tail?: (track: Track, index: number) => ReactNode;
    rowClass?: (track: Track) => string }) {
  const library = useLibrary();
  const playingId = usePlayer(currentId);
  const isPlaying = usePlayer((s) => s.playing);
  const fresh = tracks.map((t) => latest(library, t));
  const queue = (context ?? tracks).map((t) => latest(library, t));
  // Disc headings only make sense within one album, not in a mix like your stars.
  const oneAlbum = new Set(fresh.map((t) => t.albumId)).size === 1;
  const multiDisc = oneAlbum && new Set(fresh.map((t) => t.disc)).size > 1;

  return (
    <ol className="tracks" ref={listRef}>
      {fresh.map((t, i) => {
        const current = t.id === playingId;
        const ready = t.starred && t.state === "ready";
        const preview = previews && !ready;
        const showDisc = multiDisc && (i === 0 || fresh[i - 1].disc !== t.disc);
        const play = () => {
          if (current) toggle();
          else if (ready) playTracks(queue, t.id);
          else if (preview) playPreview(previewOf(t));
        };
        return (
          <li key={t.id} className="track-wrap">
            {showDisc && <div className="disc">Disc {t.disc}</div>}
            <div className={`track ${current ? "current" : ""} ${ready ? "ready" : "unready"} ${preview ? "can-preview" : ""} ${rowClass?.(t) ?? ""}`} onDoubleClick={play}>
              {lead?.(t, i)}
              <span className="num">
                {current && isPlaying ? <Bars /> : <span className="n">{numbered ? t.number : i + 1}</span>}
                {ready && (
                  <button type="button" className="hover-play" aria-label={`Play ${t.title}`} onClick={play}>
                    <Play size={14} />
                  </button>
                )}
                {preview && (
                  <button type="button" className="hover-play" onClick={play} title={current ? undefined : "Play a 30-second preview"}
                    aria-label={current && isPlaying ? `Pause ${t.title}` : `Preview ${t.title}`}>
                    {current && isPlaying ? <Pause size={14} /> : <Play size={14} />}
                  </button>
                )}
              </span>
              {showCover && <Cover src={t.cover} size={120} className="thumb" />}
              <span className="what">
                <button type="button" className="title" onClick={play} disabled={!ready && !current && !preview}
                  title={preview && !current ? "Play a 30-second preview" : undefined}>{t.title}</button>
                {/* On an album page the band's name under every song says nothing; guests still show. */}
                {t.artist !== albumArtist && (
                  <span className="sub">
                    <ArtistLink id={t.artistId} name={t.artist} />
                    {showAlbum && t.album && <> · <AlbumLink id={t.albumId} title={t.album} /></>}
                  </span>
                )}
              </span>
              {t.check ? <FlacMark song={t} verdict={t.check.verdict} upgrade={t.check.upgrade} /> : <StatusNote track={t} />}
              {tail ? tail(t, i) : t.starred ? <AddToButton track={t} /> : <span className="add-to" aria-hidden />}
              <StarButton starred={t.starred} label={t.title} onToggle={() => void setTrackStar(t.id, !t.starred).catch(() => {})} />
              <span className="time">{duration(t.durationS)}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// A cover with its title. The whole tile opens `to`; names in `sub` (an artist) link on their own.
export function Tile({ to, cover, title, sub, round = false }: { to: string; cover: string | null; title: string; sub: ReactNode; round?: boolean }) {
  return (
    <div className="tile stretch-box">
      <Link to={to} className="tile-main stretch">
        <Cover src={cover} size={500} round={round} />
        <span className="tile-title">{title}</span>
      </Link>
      <span className="tile-sub">{sub}</span>
    </div>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PlayButton({ onClick, label, disabled = false, text = "Play", playing = false }:
  { onClick: () => void; label: string; disabled?: boolean; text?: string; playing?: boolean }) {
  return (
    <button type="button" className="play-big" onClick={onClick} disabled={disabled} aria-label={label}>
      {playing ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" /></svg> : <Play size={16} />}
      {text}
    </button>
  );
}

// A soft placeholder in the page's shape while it loads.
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="skeleton" role="status" aria-label={label}>
      <span className="sk sk-title" />
      <div className="sk-grid">{Array.from({ length: 6 }, (_, i) => <span key={i} className="sk sk-tile" />)}</div>
      <span className="sk sk-line" /><span className="sk sk-line" /><span className="sk sk-line short" />
    </div>
  );
}

export function Problem({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{text}</p>
      {retry && <button type="button" className="ghost" onClick={retry}>Try again</button>}
    </div>
  );
}

// A song from search or an artist's top songs: it may not be in your stars yet.
export interface LooseSong { id: string; title: string; artist: string; artistId?: string | null; durationS: number | null; cover: string | null; albumId: string | null; albumTitle?: string | null }

// Songs that aren't ready to play offer a 30-second preview from the cover instead.
export function SongRows({ songs, rank = false, hideArtist = false, note }:
  { songs: LooseSong[]; rank?: boolean; hideArtist?: boolean; note?: (song: LooseSong) => ReactNode }) {
  const library = useLibrary();
  const previewId = usePlayer((s) => s.preview?.id ?? null);
  const previewDone = usePlayer((s) => (s.preview && s.duration ? Math.min(1, s.time / s.duration) : 0));
  const playingId = usePlayer(currentId);
  const isPlaying = usePlayer((s) => s.playing);
  const known = new Map(library.tracks.map((t) => [t.id, t]));
  const playable = songs.map((s) => known.get(s.id)).filter((t): t is Track => Boolean(t && t.starred && t.state === "ready"));

  return (
    <ol className="tracks">
      {songs.map((s, i) => {
        const t = known.get(s.id);
        const starred = library.starred.has(s.id);
        const ready = Boolean(t && starred && t.state === "ready");
        const current = s.id === playingId;
        const play = () => (current ? toggle() : ready && playTracks(playable, s.id));
        const noteTrack = t && starred ? { ...t, starred } : null;
        const previewing = previewId === s.id;
        const preview = () => playPreview({ id: s.id, title: s.title, artist: s.artist, albumId: s.albumId, albumTitle: s.albumTitle, cover: s.cover });
        return (
          <li key={s.id} className="track-wrap">
            <div className={`track ${current ? "current" : ""} ${ready ? "ready" : "unready"} ${previewing ? "previewing" : ""}`}
              onDoubleClick={ready ? play : preview}>
              {rank && (
                <span className="num">
                  {current && isPlaying ? <Bars /> : <span className="n">{i + 1}</span>}
                  {ready && <button type="button" className="hover-play" aria-label={`Play ${s.title}`} onClick={play}><Play size={14} /></button>}
                </span>
              )}
              <span className="thumb-wrap">
                <Cover src={s.cover} size={120} className="thumb" />
                {!rank && ready && <button type="button" className="thumb-play" aria-label={`Play ${s.title}`} onClick={play}><Play size={14} /></button>}
                {!ready && (
                  <button type="button" className={`thumb-play preview ${previewing ? "on" : ""}`} onClick={preview}
                    aria-label={previewing && isPlaying ? `Pause the preview of ${s.title}` : `Preview ${s.title}`}
                    title={previewing ? undefined : "Play a 30-second preview"}>
                    {previewing && isPlaying ? <Pause size={14} /> : <Play size={14} />}
                    {previewing && <i className="thumb-progress" style={{ width: `${previewDone * 100}%` }} aria-hidden />}
                  </button>
                )}
              </span>
              <span className="what">
                {ready || current
                  ? <button type="button" className="title" onClick={play}>{s.title}</button>
                  : s.albumId ? <Link to={albumPath(s.albumId)} className="title">{s.title}</Link> : <span className="title">{s.title}</span>}
                <span className="sub">
                  {note ? note(s) : <>
                    {hideArtist ? null : <ArtistLink id={s.artistId} name={s.artist} />}
                    {s.albumTitle && s.albumId ? <>{hideArtist ? "" : " · "}<AlbumLink id={s.albumId} title={s.albumTitle} /></> : null}
                  </>}
                </span>
              </span>
              {noteTrack ? <StatusNote track={noteTrack} /> : <span className={`note ${starred ? "busy" : ""}`}>{starred && <><i className="pulse" aria-hidden />Getting ready</>}</span>}
              <StarButton starred={starred} label={s.title} onToggle={() => void setTrackStar(s.id, !starred, starred ? undefined : s.title).catch(() => {})} />
              <span className="time">{duration(s.durationS)}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Switch({ on, onChange, label, id }: { on: boolean; onChange: (on: boolean) => void; label: string; id?: string }) {
  return (
    <button type="button" id={id} role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <span className="knob" />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }:
  { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""}
          onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

// The song position bar. Hovering shows the time under the pointer and a faint fill up to it;
// dragging shows where you'll land. Used by the player bar and the full-screen player.
export function SeekBar({ className, time, length, scrub, setScrub }:
  { className: string; time: number; length: number; scrub: number | null; setScrub: (value: number | null) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = scrub ?? time;
  const pct = length ? Math.min(100, (shown / length) * 100) : 0;
  const tip = scrub !== null && length ? scrub / length : hover;
  const commit = () => { if (scrub !== null) { seek(scrub); setScrub(null); } };
  return (
    <div
      className={`seek ${className} ${tip !== null ? "hovering" : ""} ${scrub !== null ? "scrubbing" : ""}`}
      style={{ ["--pct" as string]: `${pct}%`, ["--hover" as string]: `${(hover ?? 0) * 100}%` }}
      onPointerMove={(event) => {
        if (event.pointerType === "touch" && scrub === null) return;
        const box = event.currentTarget.getBoundingClientRect();
        setHover(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
      }}
      onPointerLeave={() => setHover(null)}
    >
      <span className="seek-ghost" aria-hidden />
      <span className="seek-thumb" aria-hidden />
      {tip !== null && length > 0 && (
        <span className="seek-tip" aria-hidden style={{ left: `clamp(26px, ${tip * 100}%, calc(100% - 26px))` }}>
          {duration(Math.round(tip * length))}
        </span>
      )}
      <input type="range" min={0} max={length || 1} step={1} value={shown} aria-label="Song position"
        aria-valuetext={`${duration(shown)} of ${duration(length)}`}
        onChange={(event) => setScrub(Number(event.target.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </div>
  );
}

// A button that asks for an .nzb file, then hands it on.
export function NzbButton({ label = "Upload an NZB", onFile, className = "ghost small", disabled = false }:
  { label?: string; onFile: (file: File) => void | Promise<void>; className?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className={`${className} file-button ${busy || disabled ? "is-busy" : ""}`}>
      {busy ? "Uploading…" : label}
      <input type="file" accept=".nzb,application/x-nzb" disabled={busy || disabled}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          try { await onFile(file); } finally { setBusy(false); }
        }} />
    </label>
  );
}

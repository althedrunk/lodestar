// The frame around every page: sidebar, top bar, player and, on phones, the tab bar.
import { useGlide } from "./motion.ts";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api.ts";
import { ActivityPanel } from "./activity.tsx";
import { AddToButton, Cover, SeekBar } from "./components.tsx";
import { PlaylistCover } from "./playlistui.tsx";
import { songsOf, usePlaylists } from "./playlists.ts";
import { duration, plural, qualityLabel } from "./format.ts";
import { QualityBadge } from "./flaccheck.tsx";
import * as I from "./icons.tsx";
import { setTrackStar, useLibrary } from "./library.ts";
import { setPrefs, usePrefs } from "./prefs.ts";
import {
  currentOf, cycleRepeat, next, previous, setVolume, toggle, toggleMute, toggleShuffle, usePlayer,
} from "./player.ts";
import { Link, albumPath, artistPath, navigate, playlistPath, useLocation } from "./router.tsx";
import { albumGroups, artistGroups, mixedItems } from "./stars.ts";
import { dismissToast, useToasts } from "./toast.ts";
import { useUser } from "./user.ts";
import { setNowPlaying } from "./ui.ts";
import { AlbumLink, ArtistAnd, ArtistLink } from "./names.tsx";

type Filter = "All" | "Songs" | "Albums" | "Artists";

export function Sidebar() {
  const { pathname } = useLocation();
  const library = useLibrary();
  const { playlists } = usePlaylists();
  const playingAlbum = usePlayer((s) => currentOf(s)?.albumId ?? null);
  const playingTrack = usePlayer((s) => currentOf(s)?.id ?? null);
  const [filter, setFilter] = useState<Filter>("All");
  const starred = library.tracks.filter((t) => t.starred);
  const mini = usePrefs().sidebar === "mini";
  const navGlide = useGlide<HTMLDivElement>(`${pathname}|${mini}`);
  const tabGlide = useGlide<HTMLDivElement>(`${filter}|${mini}`);

  const here = (to: string) => pathname === to || (to !== "/" && pathname.startsWith(`${to}/`));
  const nav = (to: string, label: string, icon: ReactNode, badge = 0) => (
    <Link to={to} className={`nav ${here(to) ? "on" : ""}`} aria-current={here(to) ? "page" : undefined}
      title={mini ? (badge ? `${label}: ${badge} need${badge === 1 ? "s" : ""} you` : label) : undefined}>
      {icon}<span>{label}</span>
      {badge > 0 && <b className="nav-badge" aria-label={`${badge} need${badge === 1 ? "s" : ""} you`}>{badge}</b>}
    </Link>
  );

  let list: ReactNode;
  if (filter === "Artists") {
    list = artistGroups(starred).map((a) => (
      <Link key={a.id ?? a.name} to={a.id ? artistPath(a.id) : "/library"} className="li" title={mini ? a.name : undefined}>
        <Cover src={a.cover} size={120} round />
        <span className="li-text"><span className="li-title">{a.name}</span><span className="li-sub">{plural(a.count, "song")}</span></span>
      </Link>
    ));
  } else {
    const items = filter === "Albums" ? albumGroups(starred)
      : filter === "Songs" ? starred.map((t) => ({ kind: "track" as const, track: t, latest: t.starredAt ?? 0 }))
      : mixedItems(starred);
    list = items.map((item) => item.kind === "album" ? (
      <div key={item.id} className={`li stretch-box ${item.id === playingAlbum ? "playing" : ""}`} title={mini ? `${item.title} · ${item.artist}` : undefined}>
        <Cover src={item.cover} size={120} />
        <span className="li-text"><Link to={albumPath(item.id)} className="li-title stretch">{item.title}</Link><span className="li-sub">{item.whole ? <>Album · <ArtistLink id={item.artistId} name={item.artist} /></> : <ArtistAnd id={item.artistId} name={item.artist} rest={plural(item.tracks.length, "song")} />}</span></span>
      </div>
    ) : (
      <div key={item.track.id} className={`li stretch-box ${item.track.id === playingTrack ? "playing" : ""}`} title={mini ? `${item.track.title} · ${item.track.artist}` : undefined}>
        <Cover src={item.track.cover} size={120} />
        <span className="li-text"><Link to={albumPath(item.track.albumId)} className="li-title stretch">{item.track.title}</Link><span className="li-sub"><ArtistLink id={item.track.artistId} name={item.track.artist} /></span></span>
      </div>
    ));
  }

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand-row">
        <Link to="/" className="brand" aria-label="Lodestar home"><I.Mark size={mini ? 26 : 28} /><span>Lodestar</span></Link>
        <button type="button" className="icon collapse" onClick={() => setPrefs({ sidebar: mini ? "full" : "mini" })}
          aria-label={mini ? "Expand sidebar" : "Collapse sidebar"} title={mini ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!mini}>
          <I.Panel />
        </button>
      </div>
      <div className="navs glide" ref={navGlide}>
        {nav("/", "Home", <I.Home />)}
        {nav("/search", "Search", <I.Search />)}
        {nav("/discover", "Discover", <I.Compass />)}
        {nav("/library", "Library", <I.Library />)}
        {nav("/stats", "Stats", <I.Chart />)}
        {nav("/import", "Import", <I.Inbox />, library.importsNeedingYou)}
        {nav("/settings", "Settings", <I.Gear />)}
      </div>
      <div className="stars">
        <div className="stars-head"><span>Your stars</span><span className="count">{library.loaded ? plural(starred.length, "song") : ""}</span></div>
        <div className="tabs glide" role="tablist" aria-label="Show" ref={tabGlide}>
          {(["All", "Songs", "Albums", "Artists"] as Filter[]).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
        <div className="li-list" key={filter}>
          {library.loaded && !starred.length
            ? <p className="hint">Star songs and albums you love and they'll gather here.</p>
            : <>
              {filter === "All" && playlists.map((p) => {
                const songs = songsOf(p, library);
                return (
                  <Link key={`p${p.id}`} to={playlistPath(p.id)} className="li" title={mini ? p.name : undefined}>
                    <PlaylistCover songs={songs} size={120} />
                    <span className="li-text"><span className="li-title">{p.name}</span><span className="li-sub">Playlist · {plural(songs.length, "song")}</span></span>
                  </Link>
                );
              })}
              {list}
            </>}
        </div>
      </div>
    </nav>
  );
}

export function TopBar() {
  const url = useLocation();
  const onSearch = url.pathname === "/search";
  const [text, setText] = useState(onSearch ? url.searchParams.get("q") ?? "" : "");
  const [menu, setMenu] = useState(false);
  const [activity, setActivity] = useState(false);
  const closeActivity = useCallback(() => setActivity(false), []);
  const library = useLibrary();
  const busy = library.tracks.some((t) => t.starred && t.state === "finding");
  const needsYou = library.importsNeedingYou;
  const user = useUser();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (onSearch) setText(url.searchParams.get("q") ?? "");
    else setText("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url.pathname]);

  // Results follow your typing after a short pause.
  useEffect(() => {
    const q = text.trim();
    if (!q && !onSearch) return;
    const timer = setTimeout(() => navigate(q ? `/search?q=${encodeURIComponent(q)}` : "/search", { replace: onSearch }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || (event.target as HTMLElement)?.closest("input, textarea")) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="topbar">
      <button type="button" className="icon round" aria-label="Back" onClick={() => history.back()}><I.Back /></button>
      <button type="button" className="icon round" aria-label="Forward" onClick={() => history.forward()}><I.Forward /></button>
      <Link to="/" className="brand mobile-only" aria-label="Lodestar home"><I.Mark size={20} /><span>Lodestar</span></Link>
      <label className="search">
        <I.Search size={18} />
        <span className="sr">Search</span>
        <input ref={input} type="search" id="search" value={text} placeholder="Songs, albums, artists" autoComplete="off"
          onChange={(event) => setText(event.target.value)} />
        <kbd aria-hidden>/</kbd>
      </label>
      <span className="grow" />
      <button type="button" className={`icon round activity-btn ${busy ? "busy" : ""}`} aria-label={busy ? "Activity: music is being made ready" : "Activity"}
        title="Activity" aria-expanded={activity} onClick={() => setActivity(!activity)}>
        <I.Activity />
      </button>
      {activity && <ActivityPanel onClose={closeActivity} />}
      <div className="account">
        <button type="button" className={`avatar ${needsYou ? "has-news" : ""}`} aria-label={needsYou ? `Account: ${needsYou} import${needsYou === 1 ? "" : "s"} need${needsYou === 1 ? "s" : ""} you` : "Account"} aria-expanded={menu} onClick={() => setMenu(!menu)}>
          {user ? user.name.trim().charAt(0).toUpperCase() : <I.Mark size={16} />}
        </button>
        {menu && (
          <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
            {user && <div className="menu-who"><strong>{user.name}</strong><span>@{user.username}</span></div>}
            <button type="button" role="menuitem" onClick={() => { setMenu(false); navigate("/stats"); }}>Stats</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); navigate("/import"); }}>Import{needsYou > 0 && <b className="nav-badge">{needsYou}</b>}</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); navigate("/settings"); }}>Settings</button>
            <button type="button" role="menuitem" onClick={() => { void api.signOut().finally(() => location.assign("/")); }}>Sign out</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PlayerBar() {
  const track = usePlayer(currentOf);
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const time = usePlayer((s) => Math.floor(s.time));
  const length = usePlayer((s) => Math.floor(s.duration));
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const isPreview = usePlayer((s) => s.preview !== null);
  const library = useLibrary();
  const [scrub, setScrub] = useState<number | null>(null);

  if (!track) return null;
  const starred = library.starred.has(track.id);
  const quality = qualityLabel(track.quality);
  const shown = scrub ?? time;

  return (
    <footer className="player" aria-label="Now playing">
      <SeekBar className="progress" time={time} length={length} scrub={scrub} setScrub={setScrub} />
      <div className="player-row">
        <div className="now" onClick={(e) => { if (matchMedia("(max-width: 860px)").matches && !(e.target as HTMLElement).closest("a, button")) setNowPlaying(true); }}>
          <button type="button" className="now-cover" aria-label="Open the full-screen player" onClick={() => setNowPlaying(true)}>
            <Cover key={track.id} src={track.cover} size={120} alt="" className="fade-in" />
            <span className="now-expand" aria-hidden><I.Expand size={16} /></span>
          </button>
          <div className="now-text">
            {track.albumId ? <Link to={albumPath(track.albumId)} className="now-title">{track.title}</Link> : <span className="now-title">{track.title}</span>}
            <span className="now-sub">
              {isPreview ? "Preview · " : ""}
              <ArtistLink id={track.artistId} name={track.artist} />
              {track.album ? <> · <AlbumLink id={track.albumId} title={track.album} /></> : ""}
            </span>
          </div>
          <button type="button" className={`icon star ${starred ? "on" : ""} desktop-only`} aria-pressed={starred}
            aria-label={starred ? `Remove ${track.title} from your stars` : `Add ${track.title} to your stars`}
            onClick={() => void setTrackStar(track.id, !starred, starred ? undefined : track.title).catch(() => {})}>
            <I.Star filled={starred} />
          </button>
          {starred && <AddToButton track={track} className="desktop-only always" />}
        </div>
        <div className="controls">
          <button type="button" className={`icon ${shuffle ? "lit" : ""} desktop-only`} aria-pressed={shuffle} aria-label="Shuffle" onClick={toggleShuffle}><I.Shuffle /></button>
          <button type="button" className="icon bright desktop-only" aria-label="Previous" onClick={previous}><I.Prev /></button>
          <button type="button" className={`play ${loading ? "busy" : ""}`} aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
            {playing ? <I.Pause key="pause" className="swap" /> : <I.Play key="play" className="swap" />}
          </button>
          <button type="button" className="icon bright" aria-label="Next" onClick={() => next()}><I.Next /></button>
          <button type="button" className={`icon ${repeat !== "off" ? "lit" : ""} desktop-only`} aria-label={`Repeat: ${repeat}`} onClick={cycleRepeat}>
            <I.Repeat one={repeat === "one"} />
          </button>
        </div>
        <div className="extras desktop-only">
          <span className="clock">{duration(shown)} / {duration(length)}</span>
          {quality && !isPreview && <QualityBadge song={track} format={track.quality?.format} text={quality.short} title={quality.long} />}
          <button type="button" className="icon" aria-label={muted ? "Unmute" : "Mute"} onClick={toggleMute}><I.Volume muted={muted || volume === 0} /></button>
          <Link to="/settings#sound" className="icon" aria-label="Sound settings"><I.Sliders /></Link>
          <input className="volume" type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} aria-label="Volume"
            style={{ ["--pct" as string]: `${(muted ? 0 : volume) * 100}%` }}
            onChange={(event) => setVolume(Number(event.target.value))} />
        </div>
      </div>
    </footer>
  );
}

export function MobileNav() {
  const { pathname } = useLocation();
  const item = (to: string, label: string, icon: ReactNode) => (
    <Link to={to} className={pathname === to ? "on" : ""} aria-current={pathname === to ? "page" : undefined}>{icon}<span>{label}</span></Link>
  );
  return (
    <nav className="mobile-nav" aria-label="Main">
      {item("/", "Home", <I.Home size={22} />)}
      {item("/search", "Search", <I.Search size={22} />)}
      {item("/discover", "Discover", <I.Compass size={22} />)}
      {item("/library", "Library", <I.Library size={22} />)}
      {item("/stats", "Stats", <I.Chart size={22} />)}
    </nav>
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={t.action ? "toast has-action" : "toast"}>
          <span>{t.text}</span>
          {t.action && (
            <button type="button" onClick={() => { dismissToast(t.id); t.action?.run(); }}>{t.action.label}</button>
          )}
        </div>
      ))}
    </div>
  );
}

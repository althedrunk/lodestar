import { useGlide } from "../motion.ts";
import { Loading, PlayButton, Tile, TrackList } from "../components.tsx";
import { plural } from "../format.ts";
import { useTitle } from "../hooks.ts";
import { Shuffle } from "../icons.tsx";
import { useLibrary } from "../library.ts";
import { playTracks } from "../player.ts";
import { Link, albumPath, artistPath, navigate, useLocation } from "../router.tsx";
import { albumGroups, artistGroups } from "../stars.ts";
import { MissingList } from "../missing.tsx";
import { LowerQualityList, needsBetter } from "../lowquality.tsx";
import { useState } from "react";
import { Close, Search } from "../icons.tsx";
import type { Track } from "../api.ts";
import { ArtistAnd, ArtistLink } from "../names.tsx";

const TABS = ["Songs", "Albums", "Artists", "Missing", "Quality"] as const;
type Tab = (typeof TABS)[number];
const slug = (t: Tab) => t.toLowerCase().replace(/ /g, "-");

// Searching your stars: every word has to appear in the song, artist or album name, ignoring
// case and accents, so "beyonce halo" finds "Halo" by Beyoncé.
const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function matches(t: Track, words: string[]) {
  const hay = plain(`${t.title} ${t.artist} ${t.album ?? ""}`);
  return words.every((w) => hay.includes(w));
}

export function LibraryPage() {
  useTitle("Your stars");
  const library = useLibrary();
  const asked = useLocation().searchParams.get("show");
  const tab: Tab = TABS.find((t) => slug(t) === asked) ?? "Songs";
  const tabGlide = useGlide<HTMLDivElement>(tab);
  const [query, setQuery] = useState("");
  if (!library.loaded) return <Loading />;

  const all = library.tracks.filter((t) => t.starred);
  const ready = all.filter((t) => t.state === "ready");
  const missing = all.length - ready.length;
  const lower = needsBetter(all).length;
  const words = plain(query).split(/\s+/).filter(Boolean);
  const starred = words.length ? all.filter((t) => matches(t, words)) : all;

  return (
    <div className="page">
      <header className="library-head">
        <div>
          <h1 className="page-title">Your stars</h1>
          <span className="meta">{plural(all.length, "song")}{missing > 0 && <> · <Link to="/library?show=missing" className="meta-link">{missing} not ready yet</Link></>}</span>
        </div>
        {all.length > 0 && (
          <div className="actions">
            <PlayButton label="Play all your stars" disabled={!ready.length} onClick={() => playTracks(ready)} />
            <button type="button" className="ghost" disabled={!ready.length} onClick={() => playTracks(ready, undefined, { shuffle: true })}><Shuffle size={16} />Shuffle</button>
          </div>
        )}
      </header>
      <div className="tabs big glide" role="tablist" aria-label="Show" ref={tabGlide}>
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""}
            onClick={() => navigate(`/library?show=${slug(t)}`, { replace: true })}>
            {t}{t === "Missing" && missing > 0 && <b className="tab-count">{missing}</b>}
            {t === "Quality" && lower > 0 && <b className="tab-count">{lower}</b>}
          </button>
        ))}
      </div>
      {all.length > 0 && (
        <label className="library-search">
          <Search size={17} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your stars"
            aria-label="Search your stars" autoComplete="off" spellCheck={false}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }} />
          {query && <button type="button" className="icon" aria-label="Clear the search" onClick={() => setQuery("")}><Close size={15} /></button>}
        </label>
      )}
      {!all.length && <p className="lede">Nothing here yet. Search for music you love and tap the star.</p>}
      {all.length > 0 && words.length > 0 && !starred.length && <p className="lede">Nothing in your stars matches “{query.trim()}”.</p>}
      {tab === "Missing" && starred.length > 0 && <MissingList starred={starred} />}
      {tab === "Quality" && starred.length > 0 && <LowerQualityList starred={starred} />}
      {tab === "Songs" && starred.length > 0 && <TrackList tracks={starred} showCover showAlbum numbered={false} />}
      {tab === "Albums" && (
        <div className="grid">
          {albumGroups(starred).map((g) => <Tile key={g.id} to={albumPath(g.id)} cover={g.cover} title={g.title}
            sub={g.whole ? <>Album · <ArtistLink id={g.artistId} name={g.artist} /></> : <ArtistAnd id={g.artistId} name={g.artist} rest={plural(g.tracks.length, "song")} />} />)}
        </div>
      )}
      {tab === "Artists" && (
        <div className="grid">
          {artistGroups(starred).map((a) => <Tile key={a.id ?? a.name} to={a.id ? artistPath(a.id) : "/library"} cover={a.cover} title={a.name} sub={plural(a.count, "song")} round />)}
        </div>
      )}
    </div>
  );
}

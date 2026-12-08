import { useGlide } from "../motion.ts";
import { Loading, PlayButton, Tile, TrackList } from "../components.tsx";
import { plural } from "../format.ts";
import { useTitle } from "../hooks.ts";
import { Shuffle } from "../icons.tsx";
import { useLibrary } from "../library.ts";
import { playTracks } from "../player.ts";
import { albumPath, artistPath, navigate, useLocation } from "../router.tsx";
import { albumGroups, artistGroups } from "../stars.ts";

const TABS = ["Songs", "Albums", "Artists"] as const;
type Tab = (typeof TABS)[number];

export function LibraryPage() {
  useTitle("Your stars");
  const library = useLibrary();
  const asked = useLocation().searchParams.get("show");
  const tab: Tab = TABS.find((t) => t.toLowerCase() === asked) ?? "Songs";
  const tabGlide = useGlide<HTMLDivElement>(tab);
  if (!library.loaded) return <Loading />;

  const starred = library.tracks.filter((t) => t.starred);
  const ready = starred.filter((t) => t.state === "ready");

  return (
    <div className="page">
      <header className="library-head">
        <div>
          <h1 className="page-title">Your stars</h1>
          <span className="meta">{plural(starred.length, "song")}{ready.length < starred.length ? ` · ${starred.length - ready.length} almost ready` : ""}</span>
        </div>
        {starred.length > 0 && (
          <div className="actions">
            <PlayButton label="Play all your stars" disabled={!ready.length} onClick={() => playTracks(ready)} />
            <button type="button" className="ghost" disabled={!ready.length} onClick={() => playTracks(ready, undefined, { shuffle: true })}><Shuffle size={16} />Shuffle</button>
          </div>
        )}
      </header>
      <div className="tabs big glide" role="tablist" aria-label="Show" ref={tabGlide}>
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""}
            onClick={() => navigate(`/library?show=${t.toLowerCase()}`, { replace: true })}>{t}</button>
        ))}
      </div>
      {!starred.length && <p className="lede">Nothing here yet. Search for music you love and tap the star.</p>}
      {tab === "Songs" && starred.length > 0 && <TrackList tracks={starred} showCover showAlbum numbered={false} />}
      {tab === "Albums" && (
        <div className="grid">
          {albumGroups(starred).map((g) => <Tile key={g.id} to={albumPath(g.id)} cover={g.cover} title={g.title}
            sub={g.whole ? `Album · ${g.artist}` : `${g.artist} · ${plural(g.tracks.length, "song")}`} />)}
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

import { api, type Spot, type SpotKind } from "../api.ts";
import { useState } from "react";
import { Cover, Loading, PlayButton, Problem, Section, Tile, TrackList } from "../components.tsx";
import { coverAt, greeting, plural } from "../format.ts";
import { useLoad, useTitle } from "../hooks.ts";
import { Shuffle } from "../icons.tsx";
import { latest, useLibrary } from "../library.ts";
import { currentOf, playTracks, toggle, usePlayer } from "../player.ts";
import { Link, albumPath, navigate } from "../router.tsx";
import { firstName, useUser } from "../user.ts";
import { ArtistLink } from "../names.tsx";

export function HomePage() {
  useTitle(null);
  const library = useLibrary();
  const name = firstName(useUser());
  const { data, error, reload } = useLoad(api.home, [library.starred.size]);

  if (error && !data) return <Problem text="Couldn't load your home page." retry={reload} />;
  if (!data) return <Loading />;


  return (
    <div className="page">
      <h1 className="greeting">{greeting()}{name ? `, ${name}` : ""}</h1>

      {data.spotlights?.length ? (
        <Spotlight spots={data.spotlights} />
      ) : (
        <section className="hero empty" aria-label="Get started">
          <div className="hero-body">
            <div className="hero-text">
              <span className="kicker">Welcome</span>
              <h2>Start your collection</h2>
              <p className="lede">Search for a song or an album you love and star it. It'll be ready to play in moments.</p>
              <div className="actions">
                <button type="button" className="play-big" onClick={() => { navigate("/search"); setTimeout(() => document.getElementById("search")?.focus(), 50); }}>Find music</button>
              </div>
            </div>
          </div>
        </section>
      )}

      {data.recentlyStarred.length > 0 && (
        <Section title="Recently starred" action={<Link to="/library" className="more">See all</Link>}>
          <div className="grid shelf">
            {data.recentlyStarred.slice(0, 12).map((item) => item.kind === "track"
              ? <Tile key={`t${item.id}`} to={albumPath(item.albumId)} cover={item.cover} title={item.title} sub={<ArtistLink id={item.artistId} name={item.artist} />} />
              : <Tile key={`a${item.id}`} to={albumPath(item.id)} cover={item.cover} title={item.title}
                  sub={<>{item.kind === "album" ? "Whole album" : plural(item.songs, "song")} · <ArtistLink id={item.artistId} name={item.artist} /></>} />)}
          </div>
        </Section>
      )}

      {data.onRepeat.length > 0 && (
        <Section title="On repeat" action={<span className="more quiet">Last 30 days</span>}>
          <div className="two-col">
            <TrackList tracks={data.onRepeat.map((t) => latest(library, t))} showCover numbered={false} />
          </div>
        </Section>
      )}
    </div>
  );
}

// Short names for the spotlight's other choices; the one showing gets its full line.
const SPOT_NAMES: Record<SpotKind, string> = { jump: "Jump back in", new: "New release", onthisday: "This week", forgotten: "Gone quiet" };

// The banner: one album worth a look today, its songs beside it, and the other choices
// a click away. Switching swaps the picture in place; nothing slides or moves.
function Spotlight({ spots }: { spots: Spot[] }) {
  const library = useLibrary();
  // Held by album, so starring a song here (which can drop it from the server's list)
  // doesn't swap the banner out from under you.
  const [chosen, setChosen] = useState<Spot>(spots[0]!);
  const list = spots.some((s) => s.album.id === chosen.album.id) ? spots
    : spots.some((s) => s.kind === chosen.kind) ? spots.map((s) => (s.kind === chosen.kind ? chosen : s)) : [chosen, ...spots];
  const spot = list.find((s) => s.album.id === chosen.album.id) ?? list[0]!;
  const a = spot.album;
  const { data: detail } = useLoad(() => api.album(a.id), [a.id]);
  const playingAlbum = usePlayer((s) => currentOf(s)?.albumId ?? null);
  const playing = usePlayer((s) => s.playing);

  const tracks = detail?.id === a.id ? detail.tracks.map((t) => latest(library, t)) : [];
  const starred = tracks.filter((t) => t.starred);
  const ready = starred.filter((t) => t.state === "ready");
  // Your songs if you have some from it, otherwise the album from the top.
  const shown = (starred.length ? starred : tracks).slice(0, 6);
  const total = detail?.trackCount ?? a.trackCount ?? tracks.length;
  const thisPlaying = playingAlbum === a.id;
  const meta = [a.year ? String(a.year) : null,
    starred.length ? `${starred.length} of ${plural(total, "song")} in your stars` : total ? plural(total, "song") : null].filter(Boolean);

  return (
    <section className="hero spotlight" aria-label={spot.kicker}>
      <div className="hero-glow" style={{ backgroundImage: a.cover ? `url(${coverAt(a.cover, 250)})` : undefined }} />
      <div className="hero-body">
        <Link to={albumPath(a.id)} className="hero-cover"><Cover src={a.cover} size={500} alt={`${a.title} cover`} /></Link>
        <div className="hero-text">
          {list.length > 1 ? (
            <div className="spot-tabs" role="group" aria-label="Show in the banner">
              {list.map((s) => (
                <button key={s.album.id} type="button" aria-pressed={s === spot} className={s === spot ? "on" : ""} onClick={() => setChosen(s)}>
                  {s === spot ? s.kicker : SPOT_NAMES[s.kind]}
                </button>
              ))}
            </div>
          ) : <span className="kicker">{spot.kicker}</span>}
          <h2><Link to={albumPath(a.id)}>{a.title}</Link></h2>
          <span className="meta"><ArtistLink id={a.artistId} name={a.artist} />{meta.map((m) => ` · ${m}`).join("")}</span>
          {spot.note && <span className="spot-note">{spot.note}</span>}
          <div className="actions">
            {ready.length ? (
              <>
                <PlayButton label={`Play ${a.title}`} playing={thisPlaying && playing} text={thisPlaying && playing ? "Pause" : "Play"}
                  onClick={() => (thisPlaying ? toggle() : playTracks(ready))} />
                <button type="button" className="ghost" onClick={() => playTracks(ready, undefined, { shuffle: true })}><Shuffle size={16} />Shuffle</button>
              </>
            ) : (
              <button type="button" className="play-big" onClick={() => navigate(albumPath(a.id))}>See the album</button>
            )}
          </div>
        </div>
        <div className="hero-list" aria-label={`Songs on ${a.title}`}>
          {shown.length > 0 && (
            <>
              <TrackList tracks={shown} context={ready} albumArtist={a.artist} />
              {total > shown.length && <Link to={albumPath(a.id)} className="more">{starred.length ? `All ${plural(total, "song")} on the album` : `See all ${plural(total, "song")}`}</Link>}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

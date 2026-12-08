import { api } from "../api.ts";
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
  const playingAlbum = usePlayer((s) => currentOf(s)?.albumId ?? null);
  const playing = usePlayer((s) => s.playing);

  if (error && !data) return <Problem text="Couldn't load your home page." retry={reload} />;
  if (!data) return <Loading />;

  const j = data.jumpBackIn;
  const songs = j ? j.starred.map((t) => latest(library, t)) : [];
  const thisPlaying = j && playingAlbum === j.id;

  return (
    <div className="page">
      <h1 className="greeting">{greeting()}{name ? `, ${name}` : ""}</h1>

      {j ? (
        <section className="hero" aria-label="Jump back in">
          <div className="hero-glow" style={{ backgroundImage: `url(${coverAt(j.cover, 250)})` }} />
          <div className="hero-body">
            <Link to={albumPath(j.id)} className="hero-cover"><Cover src={j.cover} size={500} alt={`${j.title} cover`} /></Link>
            <div className="hero-text">
              <span className="kicker">Jump back in</span>
              <h2><Link to={albumPath(j.id)}>{j.title}</Link></h2>
              <span className="meta"><ArtistLink id={j.artistId} name={j.artist} />{j.year ? ` · ${j.year}` : ""} · {songs.length} of {plural(j.trackCount ?? songs.length, "song")} in your stars</span>
              <div className="actions">
                <PlayButton label={`Play ${j.title}`} playing={Boolean(thisPlaying && playing)} text={thisPlaying && playing ? "Pause" : "Play"}
                  onClick={() => (thisPlaying ? toggle() : playTracks(songs))} />
                <button type="button" className="ghost" onClick={() => playTracks(songs, undefined, { shuffle: true })}><Shuffle size={16} />Shuffle</button>
              </div>
            </div>
          </div>
        </section>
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

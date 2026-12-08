import { api } from "../api.ts";
import { Cover, Loading, Problem, Section, SongRows, Tile, type LooseSong } from "../components.tsx";
import { useLoad, useTitle } from "../hooks.ts";
import { Link, albumPath, artistPath, useLocation } from "../router.tsx";
import { ArtistLink } from "../names.tsx";

// "fontaines" finds Fontaines D.C.; "the strokes" and "strokes" both find The Strokes.
const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, "").replace(/^the /, "").trim();

const kind = (type: string | null) => (type === "single" ? "Single" : type === "ep" ? "EP" : type === "compile" ? "Compilation" : "Album");

export function SearchPage() {
  const q = useLocation().searchParams.get("q")?.trim() ?? "";
  useTitle(q ? `“${q}”` : "Search");
  const { data, error, reload } = useLoad(() => (q ? api.search(q) : Promise.resolve(null)), [q]);

  if (!q) {
    return (
      <div className="page">
        <h1 className="page-title">Search</h1>
        <p className="lede">Find any song, album or artist. Star what you love and it joins your collection.</p>
      </div>
    );
  }
  if (error && !data) return <Problem text="Search isn't answering right now." retry={reload} />;
  if (!data) return <Loading label="Searching" />;
  if (!data.tracks.length && !data.albums.length && !data.artists.length)
    return <div className="page"><h1 className="page-title">Nothing for “{q}”</h1><p className="lede">Check the spelling, or try fewer words.</p></div>;

  const asSong = (t: (typeof data.tracks)[number]): LooseSong => ({
    id: t.id, title: t.title, artist: t.artist, artistId: data.artists.find((a) => a.name === t.artist)?.id ?? null, durationS: t.durationS,
    cover: t.album?.cover ?? null, albumId: t.album?.id ?? null, albumTitle: t.album?.title,
  });
  // When you typed an artist's name, they come first with their songs beside them.
  const best = data.artists.find((a) => fold(a.name) === fold(q) || (fold(q).length >= 3 && fold(a.name).startsWith(fold(q))));
  const theirs = best ? data.tracks.filter((t) => t.artist === best.name).slice(0, 4) : [];
  const songs = data.tracks.filter((t) => !theirs.includes(t)).slice(0, best ? 6 : 8);
  const artists = data.artists.filter((a) => a !== best);

  return (
    <div className="page">
      {best && (
        <section className="best" aria-label="Best match">
          <Link to={artistPath(best.id)} className="best-artist">
            <Cover src={best.picture} size={250} round alt="" />
            <span className="best-name">{best.name}</span>
            <span className="best-sub">Artist</span>
          </Link>
          {theirs.length > 0 && <div className="best-songs"><SongRows hideArtist songs={theirs.map(asSong)} /></div>}
        </section>
      )}
      {songs.length > 0 && (
        <Section title="Songs">
          <SongRows songs={songs.map(asSong)} />
        </Section>
      )}
      {data.albums.length > 0 && (
        <Section title="Albums">
          <div className="grid shelf">
            {data.albums.slice(0, 12).map((a) => <Tile key={a.id} to={albumPath(a.id)} cover={a.cover} title={a.title} sub={<>{kind(a.type)} · <ArtistLink id={data.artists.find((x) => x.name === a.artist)?.id} name={a.artist} /></>} />)}
          </div>
        </Section>
      )}
      {artists.length > 0 && (
        <Section title={best ? "Other artists" : "Artists"}>
          <div className="grid shelf">
            {artists.map((a) => <Tile key={a.id} to={artistPath(a.id)} cover={a.picture} title={a.name} sub="Artist" round />)}
          </div>
        </Section>
      )}
    </div>
  );
}

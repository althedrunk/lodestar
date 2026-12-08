// Discover: new music picked from what you star and play. Which sections show, and in what
// order, is chosen in Settings. Songs you haven't starred can be previewed for 30 seconds.
import { api, type DiscoverSection } from "../api.ts";
import { Cover, Loading, Problem, Section, SongRows, Tile } from "../components.tsx";
import { useLoad, useTitle } from "../hooks.ts";
import { useLibrary } from "../library.ts";
import { Link, albumPath, artistPath } from "../router.tsx";
import { ArtistAnd, ArtistLink } from "../names.tsx";

const kind = (type: string | null) => (type === "single" ? "Single" : type === "ep" ? "EP" : type === "compile" ? "Compilation" : "Album");

// "Out today", "3 days ago", "2 weeks ago", then the date itself.
function released(iso: string) {
  const days = Math.round((Date.now() - new Date(`${iso}T12:00:00Z`).getTime()) / 86400_000);
  if (days <= 0) return "Out today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 28) return `${Math.round(days / 7)} week${Math.round(days / 7) === 1 ? "" : "s"} ago`;
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// "Oasis", "Oasis and Interpol", "Oasis, Interpol and Coldplay".
function names(list: string[]) {
  const unique = [...new Set(list)].slice(0, 3);
  return unique.length < 2 ? unique.join("") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

function Part({ section }: { section: DiscoverSection }) {
  switch (section.id) {
    case "new":
      return (
        <Section title="New from your artists">
          <div className="grid shelf">
            {section.items.map((r) => (
              <Tile key={r.id} to={albumPath(r.id)} cover={r.cover} title={r.title} sub={<ArtistAnd id={r.artistId} name={r.artist} rest={`${r.type === "album" ? "Album, " : ""}${released(r.released)}`} />} />
            ))}
          </div>
        </Section>
      );
    case "picks":
      return (
        <Section title="Songs picked for you" action={<span className="more quiet">New each day</span>}>
          <p className="disc-why">From the circles of {names(section.items.map((s) => s.because))}. Press a cover to hear 30 seconds.</p>
          <div className="two-col">
            <SongRows songs={section.items.map((s) => ({
              id: s.id, title: s.title, artist: s.artist, artistId: s.artistId, durationS: s.durationS,
              cover: s.album?.cover ?? null, albumId: s.album?.id ?? null, albumTitle: s.album?.title,
            }))} />
          </div>
        </Section>
      );
    case "similar":
      return (
        <Section title="Artists like yours">
          <div className="grid shelf">
            {section.items.map((a) => <Tile key={a.id} to={artistPath(a.id)} cover={a.picture} title={a.name} sub={`Like ${a.because}`} round />)}
          </div>
        </Section>
      );
    case "charts":
      return (
        <Section title="What's big right now" action={<span className="more quiet">Albums chart</span>}>
          <ol className="chart">
            {section.items.map((a) => (
              <li key={a.id} className="chart-row stretch-box">
                <span className="chart-pos">{a.position}</span>
                <Cover src={a.cover} size={120} />
                <span className="chart-text"><Link to={albumPath(a.id)} className="stretch"><strong>{a.title}</strong></Link><span><ArtistLink id={a.artistId} name={a.artist} /></span></span>
              </li>
            ))}
          </ol>
        </Section>
      );
  }
}

export function DiscoverPage() {
  useTitle("Discover");
  const library = useLibrary();
  const { data, error, reload } = useLoad(api.discover, []);

  if (error && !data) return <Problem text="Couldn't put Discover together just now." retry={reload} />;
  if (!data) return <Loading label="Picking music for you" />;

  const stars = library.tracks.some((t) => t.starred);
  const shown = data.sections.filter((s) => s.items.length > 0);

  return (
    <div className="page discover">
      <header className="disc-head">
        <h1 className="page-title">Discover</h1>
        <p className="lede">
          {stars ? "Picked from what you star and play, and fresh each day." : "Star a few songs you love and Discover fills up with music picked for you."}
        </p>
      </header>
      {shown.map((s) => <Part key={s.id} section={s} />)}
      {!data.sections.length && <p className="lede">Every Discover section is switched off. Turn some back on in <Link to="/settings#discover">Settings</Link>.</p>}
      <p className="disc-foot">Choose what shows here, and in what order, in <Link to="/settings#discover">Settings</Link>.</p>
    </div>
  );
}

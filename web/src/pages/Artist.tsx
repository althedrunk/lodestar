import { useState } from "react";
import { api, type ArtistHistory } from "../api.ts";
import { Cover, Loading, Problem, Section, SongRows, Tile } from "../components.tsx";
import { coverAt, plural } from "../format.ts";
import { useLoad, useTitle } from "../hooks.ts";
import { useLibrary } from "../library.ts";
import { Link, albumPath } from "../router.tsx";

type Release = { id: string; title: string; type: string | null; year: number | null; cover: string | null };

// "Romance (Deluxe Edition)" and "Romance" are one record: editions share a card.
const EDITION = /\s*[([][^)\]]*\b(deluxe|expanded|edition|remaster(ed)?|anniversary|bonus|special|version)\b[^)\]]*[)\]]\s*$/i;
const baseTitle = (title: string) => title.replace(EDITION, "").trim().toLowerCase();

function byRecord(list: Release[], starredAlbums: Set<string>) {
  const groups = new Map<string, Release[]>();
  for (const r of list) {
    const key = baseTitle(r.title);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  // The edition holding your stars leads; otherwise the plain one, then the oldest.
  return [...groups.values()].map((editions) => {
    const lead = editions.find((e) => starredAlbums.has(e.id))
      ?? editions.find((e) => !EDITION.test(e.title))
      ?? [...editions].sort((a, b) => (a.year ?? 0) - (b.year ?? 0))[0]!;
    return { lead, editions: editions.length, year: Math.min(...editions.map((e) => e.year ?? Infinity)) };
  });
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const nth = (n: number) => `${n.toLocaleString("en-GB")}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const hours = (minutes: number) => minutes < 120 ? `${minutes} minutes` : `${Math.round(minutes / 60).toLocaleString("en-GB")} hours`;

// You and this artist, from your listening history: since when, how much, and milestones.
function YouAnd({ name, h }: { name: string; h: ArtistHistory }) {
  return (
    <Section title={`You and ${name}`}>
      <div className="you-and">
        <div className="you-and-nums">
          <span><strong>{h.listens.toLocaleString("en-GB")}</strong>{h.listens === 1 ? "listen" : "listens"}</span>
          <span><strong>{hours(h.minutes).split(" ")[0]}</strong>{hours(h.minutes).split(" ")[1]}</span>
          <span><strong>{new Date(h.first.at).getFullYear()}</strong>first played</span>
        </div>
        <ul className="st-facts">
          <li><strong>First listen</strong><span>“{h.first.title}”, on {day(h.first.at)}.</span></li>
          {h.top.listens > 1 && <li><strong>Most played</strong><span>“{h.top.title}”, {h.top.listens.toLocaleString("en-GB")} times.</span></li>}
          {h.milestones.map((m) => (
            <li key={m.n}><strong>{nth(m.n)} listen</strong><span>“{m.title}”, on {day(m.at)}.</span></li>
          ))}
          <li><strong>Last listen</strong><span>“{h.last.title}”, on {day(h.last.at)}.</span></li>
        </ul>
      </div>
    </Section>
  );
}

const SINGLES_SHOWN = 12;
const POPULAR_SHOWN = 5;

export function ArtistPage({ id }: { id: string }) {
  const library = useLibrary();
  const { data, error, reload } = useLoad(() => api.artist(id), [id]);
  const [allSingles, setAllSingles] = useState(false);
  const [morePopular, setMorePopular] = useState(false);
  useTitle(data?.name);

  if (error && !data) return <Problem text="Couldn't open this artist." retry={reload} />;
  if (!data || data.id !== id) return <Loading />;

  const yours = library.tracks.filter((t) => t.starred && t.artistId === id).length;
  const starredAlbums = new Set(library.tracks.filter((t) => t.starred).map((t) => t.albumId));
  const albums = byRecord(data.albums.filter((a) => a.type === "album" || a.type === "compile"), starredAlbums);
  const singles = byRecord(data.albums.filter((a) => a.type === "single" || a.type === "ep"), starredAlbums);
  // A title track single (Skinty Fia, the single) repeats the album card above, so it is left out.
  const onAlbums = new Set(albums.map((a) => baseTitle(a.lead.title)));
  const loose = singles.filter((s) => !onAlbums.has(baseTitle(s.lead.title)));
  const covers = new Map(data.albums.map((a) => [a.id, a.cover]));
  const popular = morePopular ? data.top : data.top.slice(0, POPULAR_SHOWN);

  return (
    <div className="page artist-page">
      <div className="page-glow" style={{ backgroundImage: `url(${coverAt(data.picture, 250) ?? data.picture})` }} />
      <header className="artist-head">
        <Cover src={data.picture} size={500} alt="" className="artist-photo" />
        <div>
          <h1>{data.name}</h1>
          <span className="meta">
            {[albums.length ? plural(albums.length, "album") : "", yours ? `${plural(yours, "song")} in your stars` : ""].filter(Boolean).join(" · ") || "Nothing in your stars yet"}
          </span>
        </div>
      </header>
      {data.top.length > 0 && (
        <Section title="Popular">
          <SongRows rank hideArtist songs={popular.map((t) => ({
            id: t.id, title: t.title, artist: data.name, durationS: t.durationS,
            cover: t.album ? covers.get(t.album.id) ?? null : null, albumId: t.album?.id ?? null, albumTitle: t.album?.title,
          }))} />
          {data.top.length > POPULAR_SHOWN && (
            <button type="button" className="text-button more-toggle" onClick={() => setMorePopular(!morePopular)}>
              {morePopular ? "Show fewer" : `Show ${data.top.length - POPULAR_SHOWN} more`}
            </button>
          )}
        </Section>
      )}
      {data.history && <YouAnd name={data.name} h={data.history} />}
      {albums.length > 0 && (
        <Section title="Albums">
          <div className="grid">
            {albums.map(({ lead, editions, year }) => (
              <Tile key={lead.id} to={albumPath(lead.id)} cover={lead.cover} title={lead.title.replace(EDITION, "")}
                sub={[Number.isFinite(year) ? year : "", editions > 1 ? `${editions} editions` : ""].filter(Boolean).join(" · ")} />
            ))}
          </div>
        </Section>
      )}
      {loose.length > 0 && (
        <Section title="Singles and EPs">
          <ol className="releases">
            {(allSingles ? loose : loose.slice(0, SINGLES_SHOWN)).map(({ lead, year }) => (
              <li key={lead.id}>
                <Link to={albumPath(lead.id)} className="release">
                  <Cover src={lead.cover} size={120} />
                  <span className="release-title">{lead.title}</span>
                  <span className="release-sub">{[lead.type === "ep" ? "EP" : "Single", Number.isFinite(year) ? year : ""].filter(Boolean).join(" · ")}</span>
                </Link>
              </li>
            ))}
          </ol>
          {loose.length > SINGLES_SHOWN && (
            <button type="button" className="text-button more-toggle" onClick={() => setAllSingles(!allSingles)}>
              {allSingles ? "Show fewer" : `Show all ${loose.length}`}
            </button>
          )}
        </Section>
      )}
    </div>
  );
}

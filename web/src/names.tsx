// Artist and album names that are always links. An artist Lodestar has no id for (from your
// listening history, a look-alike, an import) is found by name when you click it.
import { useEffect, useState, type MouseEvent } from "react";
import { api } from "./api.ts";
import { Loading } from "./components.tsx";
import { Link, albumPath, artistPath, navigate } from "./router.tsx";

export const artistByName = (name: string) => `/artist?name=${encodeURIComponent(name)}`;

type Click = (event: MouseEvent<HTMLAnchorElement>) => void;

export function ArtistLink({ id, name, onClick, className = "" }: { id?: string | null; name: string; onClick?: Click; className?: string }) {
  if (!name) return null;
  return <Link to={id ? artistPath(id) : artistByName(name)} className={`name-link ${className}`} onClick={onClick}>{name}</Link>;
}

export function AlbumLink({ id, title, onClick }: { id?: string | null; title: string; onClick?: Click }) {
  if (!title) return null;
  if (!id) return <>{title}</>;
  return <Link to={albumPath(id)} className="name-link" onClick={onClick}>{title}</Link>;
}

// "Artist · 12 songs": the artist links, the rest is plain.
export function ArtistAnd({ id, name, rest }: { id?: string | null; name: string; rest?: string | false | null }) {
  return <><ArtistLink id={id} name={name} />{rest ? ` · ${rest}` : ""}</>;
}

const plainName = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// /artist?name=…: looks the artist up and opens their page. The best match is the one whose name
// is the same; failing that, the first artist the search finds. Duets ("A & B") open A.
export function FindArtist({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const first = name.split(/\s+(?:&|feat\.?|ft\.?|featuring|x|with)\s+|,\s*/i)[0] || name;
    (async () => {
      for (const query of first === name ? [name] : [name, first]) {
        const found = await api.search(query).catch(() => null);
        const artists = found?.artists ?? [];
        const best = artists.find((a) => plainName(a.name) === plainName(query)) ?? artists.find((a) => plainName(a.name) === plainName(first)) ?? artists[0];
        if (!alive) return;
        if (best) { navigate(artistPath(best.id), { replace: true }); return; }
      }
      if (alive) setFailed(true);
    })();
    return () => { alive = false; };
  }, [name]);
  if (!failed) return <Loading label={`Finding ${name}`} />;
  return (
    <div className="page">
      <h1 className="page-title">{name}</h1>
      <p className="lede">Couldn't find this artist. <Link to={`/search?q=${encodeURIComponent(name)}`}>Search for “{name}”</Link> instead.</p>
    </div>
  );
}

import { api } from "../api.ts";
import { Cover, Loading, PlayButton, Problem, Section, Tile, TrackList, previewOf } from "../components.tsx";
import { coverAt, friendlyNote, longDuration, plural, qualityLabel, untilText } from "../format.ts";
import { useLoad, useTitle } from "../hooks.ts";
import { AddTo, Layers, Shuffle, Star } from "../icons.tsx";
import { CopiesSheet } from "../copies.tsx";
import { toast } from "../toast.ts";
import { askPlaylist } from "../playlists.ts";
import { useCallback, useState } from "react";
import { latest, refreshLibrary, setAlbumStar, useLibrary } from "../library.ts";
import { currentOf, playPreview, playTracks, toggle, usePlayer } from "../player.ts";
import { Link, albumPath, artistPath } from "../router.tsx";
import { ArtistLink } from "../names.tsx";

const kind = (type: string | null) => (type === "single" ? "Single" : type === "ep" ? "EP" : type === "compile" ? "Compilation" : "Album");

export function AlbumPage({ id }: { id: string }) {
  const library = useLibrary();
  const { data, error, reload } = useLoad(() => api.album(id), [id]);
  const more = useLoad(() => (data?.artistId ? api.artist(data.artistId) : Promise.resolve(null)), [data?.artistId]);
  const playingAlbum = usePlayer((s) => currentOf(s)?.albumId ?? null);
  const playing = usePlayer((s) => s.playing);
  const previewing = usePlayer((s) => s.preview !== null);
  const [copiesOpen, setCopiesOpen] = useState(false);
  const closeCopies = useCallback(() => setCopiesOpen(false), []);
  const [looking, setLooking] = useState(false);
  useTitle(data ? `${data.title} by ${data.artist}` : null);

  if (error && !data) return <Problem text="Couldn't open this album." retry={reload} />;
  if (!data || data.id !== id) return <Loading />;

  const tracks = data.tracks.map((t) => latest(library, t));
  const starred = tracks.filter((t) => t.starred);
  const ready = starred.filter((t) => t.state === "ready");
  const all = starred.length === tracks.length && tracks.length > 0;
  const thisPlaying = playingAlbum === data.id;
  // With nothing of yours to play here, the big button plays a preview of the first song. A paused
  // preview doesn't hold the button back from playing the songs you do have.
  const resume = thisPlaying && (playing || !previewing || !ready.length);
  const offerPreview = !ready.length && (!thisPlaying || previewing);
  const playText = thisPlaying && playing ? "Pause" : offerPreview ? "Preview" : "Play";
  const playAlbum = () => {
    if (resume) toggle();
    else if (ready.length) playTracks(ready);
    else if (tracks[0]) playPreview(previewOf(tracks[0]));
  };
  const quality = qualityLabel(ready.find((t) => t.quality)?.quality);
  const others = (more.data?.albums ?? [])
    .filter((a) => a.id !== data.id && a.type === "album")
    .filter((a, i, list) => list.findIndex((b) => b.title.toLowerCase() === a.title.toLowerCase()) === i)
    .slice(0, 6);

  const notFound = starred.some((t) => t.state === "not-found");
  const lookAgain = async () => {
    setLooking(true);
    try { await api.lookAgain(data.id); toast("Looking again"); reload(); await refreshLibrary(); }
    catch (e) { toast((e as Error).message); }
    finally { setLooking(false); }
  };

  const toggleAlbum = () => void setAlbumStar(data.id, tracks.map((t) => t.id), !all, all ? undefined : data.title).catch(() => {});

  return (
    <div className="page album-page">
      <div className="page-glow" style={{ backgroundImage: `url(${coverAt(data.cover, 250)})` }} />
      <div className="album-layout">
        <aside className="sleeve">
          <Cover src={data.cover} size={1000} alt={`${data.title} cover`} className="sleeve-cover" />
          <div className="sleeve-text">
            <h1>{data.title}</h1>
            <ArtistLink id={data.artistId} name={data.artist} className="by" />
            <span className="meta">{[kind(data.type), data.year, plural(tracks.length, "song"), longDuration(data.durationS)].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="actions">
            <PlayButton label={`${playText} ${offerPreview && tracks[0] && !thisPlaying ? tracks[0].title : data.title}`} disabled={!tracks.length}
              playing={thisPlaying && playing} text={playText} onClick={playAlbum} />
            <button type="button" className={`ghost ${all ? "lit" : ""}`} aria-pressed={all} onClick={toggleAlbum}>
              <Star size={16} filled={all} />{all ? "In your stars" : "Star album"}
            </button>
            <button type="button" className="icon big" aria-label={`Shuffle ${data.title}`} disabled={!ready.length} onClick={() => playTracks(ready, undefined, { shuffle: true })}><Shuffle size={20} /></button>
            {starred.length > 0 && <button type="button" className="icon big" aria-label={`Add your stars from ${data.title} to a playlist`} title="Add to a playlist" onClick={() => askPlaylist(starred, data.title)}><AddTo size={20} /></button>}
          </div>
          {notFound && data.waiting && (
            <div className="waiting-card" role="status">
              <strong>Not available yet</strong>
              <p>{friendlyNote(data.waiting.note)}. Lodestar looks again {untilText(data.waiting.retryAt)}.</p>
              <div className="waiting-actions">
                <button type="button" className="ghost small" disabled={looking} onClick={() => void lookAgain()}>{looking ? "Looking…" : "Look again now"}</button>
                <button type="button" className="text-button" onClick={() => setCopiesOpen(true)}>Choose a copy yourself</button>
              </div>
            </div>
          )}
          <p className="aside-note">
            {starred.length ? `${starred.length} of ${plural(tracks.length, "song")} in your stars.` : "Pick a song to hear 30 seconds of it. Star the ones you love to add them to your collection."}
            {quality ? ` ${quality.long}.` : ""}
            {starred.length > 0 && (
              <button type="button" className="ghost small copies-btn" onClick={() => setCopiesOpen(true)}><Layers size={15} />Copies and quality</button>
            )}
          </p>
        </aside>
        <div className="album-tracks">
          <TrackList tracks={tracks} previews albumArtist={data.artist} />
        </div>
      </div>
      {copiesOpen && <CopiesSheet albumId={data.id} title={data.title} artist={data.artist} onClose={closeCopies} onChanged={reload} />}
      {others.length > 0 && (
        <Section title={`More from ${data.artist}`} action={data.artistId ? <Link to={artistPath(data.artistId)} className="more">All releases</Link> : undefined}>
          <div className="grid">
            {others.map((a) => <Tile key={a.id} to={albumPath(a.id)} cover={a.cover} title={a.title} sub={a.year ?? ""} />)}
          </div>
        </Section>
      )}
    </div>
  );
}

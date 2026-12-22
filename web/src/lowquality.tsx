// The Quality tab in Your stars: starred songs whose copy falls short of the quality you
// chose, such as an MP3 when you asked for lossless, or a FLAC the check says was made from an
// MP3. Each one can look for a better copy (which also tries other albums with the same
// recording) or be kept as it is. Ideally this list is empty.
import { useEffect, useState } from "react";
import { api, type QualityChoice, type Track } from "./api.ts";
import { Cover, TrackList } from "./components.tsx";
import { isHires, plural, qualityLabel } from "./format.ts";
import * as I from "./icons.tsx";
import { refreshLibrary } from "./library.ts";
import { ArtistLink } from "./names.tsx";
import { Link, albumPath } from "./router.tsx";
import { toast } from "./toast.ts";

const QUALITY_NAME: Record<QualityChoice, string> = { lossless: "Lossless", hires: "Hi-res", compact: "Compact" };

// Songs below your quality you haven't chosen to keep: the count on the tab.
export const lowerQuality = (starred: Track[]) => starred.filter((t) => t.state === "ready" && t.short);
export const needsBetter = (starred: Track[]) => lowerQuality(starred).filter((t) => t.upgrade !== "kept");

// What the songs that pass really are. Hi-Res takes CD quality where no 24-bit copy exists, so
// it says how many of each there are rather than calling them all Hi-Res.
function whatPasses(starred: Track[]): string {
  const ready = starred.filter((t) => t.state === "ready");
  if (!ready.length) return "None of these songs have a copy yet.";
  const hires = ready.filter((t) => isHires(t.quality)).length;
  const cd = ready.length - hires;
  if (ready.length === 1) return `The one song with a copy is lossless, in ${hires ? "Hi-Res" : "CD quality"}.`;
  const kinds = !hires ? "all CD quality" : !cd ? "all Hi-Res" : `${hires} Hi-Res and ${cd} CD quality`;
  return `All ${ready.length} songs with a copy are lossless: ${kinds}.`;
}

function whatItIs(t: Track): string {
  if (t.check && (t.check.verdict === "lossy" || t.check.verdict === "lossy-high")) return "A FLAC that was probably made from an MP3 or AAC";
  const q = qualityLabel(t.quality);
  return q ? `Playing as ${q.long}` : "Playing from a copy of unknown quality";
}

function whereItStands(t: Track): string | null {
  switch (t.upgrade) {
    case "looking": return "Looking for a better copy now.";
    case "none-found": return "No better copy found the last time Lodestar looked.";
    case "kept": return "You chose to keep this copy.";
    default: return null;
  }
}

export function LowerQualityList({ starred }: { starred: Track[] }) {
  const [quality, setQuality] = useState<QualityChoice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { void api.preferences().then((p) => setQuality(p.quality), () => {}); }, []);

  const songs = lowerQuality(starred).sort((a, b) => Number(a.upgrade === "kept") - Number(b.upgrade === "kept") || (b.starredAt ?? 0) - (a.starredAt ?? 0));
  const open = songs.filter((t) => t.upgrade !== "kept").length;
  const wanted = quality ? QUALITY_NAME[quality] : "";

  const act = async (t: Track, what: "better" | "keep") => {
    setBusy(t.id);
    try {
      if (what === "better") { await api.findBetter(t.id); toast(`Looking for a better copy of ${t.title}`); }
      else { await api.keepCopy(t.id); toast(`Keeping ${t.title} as it is`); }
      await refreshLibrary();
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(null); }
  };

  if (quality === "compact") {
    return <p className="activity-quiet missing-none"><I.Mark size={16} /> You chose Compact in Settings, so any copy will do.</p>;
  }
  if (!songs.length) {
    const waiting = starred.filter((t) => t.state !== "ready").length;
    return (
      <p className="activity-quiet missing-none">
        <I.Mark size={16} /> {whatPasses(starred)}
        {waiting > 0 && <> <Link to="/library?show=missing" className="meta-link">{plural(waiting, "song")} still {waiting === 1 ? "has" : "have"} no copy.</Link></>}
      </p>
    );
  }

  return (
    <div className="missing">
      <p className="missing-intro">
        {open ? `${plural(open, "song")} ${open === 1 ? "is" : "are"} below the quality you chose${wanted ? ` (${wanted})` : ""}.` : "Nothing left to deal with."}
        {" "}{songs.length === 1 ? "It plays as it is" : "They play as they are"}. Looking for a better copy also tries other albums with the same recording.
        {" "}To pick a copy yourself, open the album and choose Copies.
      </p>
      {songs.map((t) => {
        const stands = whereItStands(t);
        return (
          <article key={t.id} className={`missing-card${t.upgrade === "kept" ? "" : " later"}`}>
            <header className="missing-top">
              <div className="missing-album stretch-box">
                <Cover src={t.cover} size={120} />
                <span>
                  <Link to={albumPath(t.albumId)} className="stretch"><strong>{t.album ?? t.title}</strong></Link>
                  <span><ArtistLink id={t.artistId} name={t.artist} /></span>
                </span>
              </div>
              <Link to={albumPath(t.albumId)} className="icon round" aria-label={`Open ${t.album ?? t.title}`}><I.Forward size={16} /></Link>
            </header>
            <div className="missing-why">
              <p><strong>{whatItIs(t)}.</strong>{stands ? ` ${stands}` : ""}</p>
              <div className="waiting-actions">
                {t.upgrade !== "looking" && (
                  <button type="button" className="ghost small" disabled={busy === t.id} onClick={() => void act(t, "better")}>
                    {busy === t.id ? "Asking…" : t.upgrade === "none-found" || t.upgrade === "kept" ? "Look again" : "Look for a better copy"}
                  </button>
                )}
                {t.upgrade !== "kept" && (
                  <button type="button" className="text-button" disabled={busy === t.id} onClick={() => void act(t, "keep")}>Keep this one</button>
                )}
              </div>
            </div>
            <TrackList tracks={[t]} numbered={false} />
          </article>
        );
      })}
    </div>
  );
}

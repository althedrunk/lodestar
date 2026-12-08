// The FLAC check on the website: the marker on a song that failed it, the sheet with the
// song's spectrogram (what Lodestar heard), and the FLAC check section in Settings.
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, type FlacCheck, type FlacPicture, type FlacSummary, type FlacUpgrade, type FlacVerdict } from "./api.ts";
import { Cover, Segmented, Switch } from "./components.tsx";
import { plural } from "./format.ts";
import * as I from "./icons.tsx";
import { refreshLibrary } from "./library.ts";
import { Link, albumPath } from "./router.tsx";
import { toast } from "./toast.ts";
import { AlbumLink, ArtistLink } from "./names.tsx";

export interface FlacSong { id: string; title: string; artist: string; albumId: string }

const HEADLINE: Record<FlacVerdict, string> = {
  genuine: "Looks like a true FLAC",
  lossy: "Probably made from an MP3 or AAC",
  "lossy-high": "Possibly made from a high-quality MP3 or AAC",
  upsampled: "Probably not true hi-res",
  unknown: "Couldn't tell",
};
const SHORT: Partial<Record<FlacVerdict, string>> = { lossy: "Not true FLAC", "lossy-high": "Not true FLAC?", upsampled: "Not true hi-res" };
const UPGRADE: Record<FlacUpgrade, string> = {
  none: "",
  looking: "Lodestar is looking for a better copy. This one plays until it finds one.",
  "none-found": "No better copy was found, so this one stays. Lodestar won't look again unless you ask.",
  kept: "You chose to keep this copy.",
};
const flagged = (v: FlacVerdict) => v === "lossy" || v === "lossy-high" || v === "upsampled";
const khz = (hz: number) => `${+(hz / 1000).toFixed(1)} kHz`;

// The small marker beside a song that failed the check. It opens the sheet.
export function FlacMark({ song, verdict, upgrade }: { song: FlacSong; verdict: FlacVerdict; upgrade: FlacUpgrade }) {
  const [open, setOpen] = useState(false);
  const text = SHORT[verdict];
  if (!text) return null;
  return (
    <>
      <button type="button" className={`flac-mark ${upgrade === "looking" ? "looking" : ""}`} title={`${HEADLINE[verdict]}. Click to see why.`}
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}>
        {text}
      </button>
      {open && <FlacSheet song={song} onClose={() => setOpen(false)} />}
    </>
  );
}

// The quality badge in the players. On a FLAC it opens the FLAC check, graph and all.
export function QualityBadge({ song, format, text, title }: { song: FlacSong; format: string | null | undefined; text: string; title: string }) {
  const [open, setOpen] = useState(false);
  if (format?.toLowerCase() !== "flac" || !song.albumId) return <span className="badge" title={title}>{text}</span>;
  return (
    <>
      <button type="button" className="badge badge-button" title={`${title}. Click for the FLAC check.`} onClick={(event) => { event.stopPropagation(); setOpen(true); }}>{text}</button>
      {open && <FlacSheet song={song} onClose={() => setOpen(false)} />}
    </>
  );
}

// Dark to bright, through the accent's blue: quiet is dark, loud is light.
function colour(v: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0, [8, 10, 20]], [0.35, [18, 32, 78]], [0.55, [40, 96, 190]], [0.72, [110, 180, 245]], [0.86, [210, 236, 255]], [1, [255, 255, 255]],
  ];
  const t = v / 255;
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i];
      const f = (t - a) / (b - a);
      return [0, 1, 2].map((j) => Math.round(ca[j] + (cb[j] - ca[j]) * f)) as [number, number, number];
    }
  }
  return stops[stops.length - 1][1];
}

function Spectrogram({ picture, check }: { picture: FlacPicture; check: FlacCheck }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const nyquist = picture.sampleRate / 2;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = picture.columns;
    c.height = picture.rows;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(picture.columns, picture.rows);
    const data = Uint8Array.from(atob(picture.data), (ch) => ch.charCodeAt(0));
    for (let x = 0; x < picture.columns; x++) {
      for (let r = 0; r < picture.rows; r++) {
        const [red, green, blue] = colour(data[x * picture.rows + r]);
        const at = ((picture.rows - 1 - r) * picture.columns + x) * 4;
        img.data[at] = red; img.data[at + 1] = green; img.data[at + 2] = blue; img.data[at + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [picture]);

  const step = nyquist > 30000 ? 10000 : 5000;
  const ticks = Array.from({ length: Math.floor(nyquist / step) + 1 }, (_, i) => i * step).filter((f) => f <= nyquist);
  const at = (hz: number) => `${(hz / nyquist) * 100}%`;
  const ceiling = check.verdict === "lossy" || check.verdict === "lossy-high" ? check.cutoffHz : null;
  return (
    <figure className="spectro">
      <div className="spectro-plot">
        <canvas ref={canvas} role="img" aria-label={`Spectrogram. ${check.note}.`} />
        {ceiling && <span className="spectro-line" style={{ bottom: at(ceiling) }}><b>Stops at {khz(ceiling)}</b></span>}
        {check.verdict === "upsampled" && <span className="spectro-line" style={{ bottom: at(22050) }}><b>CD limit, 22 kHz</b></span>}
        <div className="spectro-axis" aria-hidden>
          {ticks.map((f) => <span key={f} style={{ bottom: at(f) }}>{f === 0 ? "0" : `${f / 1000}k`}</span>)}
        </div>
      </div>
      <figcaption>
        {Math.round(picture.seconds)} seconds from the middle of the song. Higher pitches are higher up and brighter is louder.
        A true CD-quality FLAC usually reaches the top or fades out gently; one made from an MP3 stops at a flat ceiling.
      </figcaption>
    </figure>
  );
}

export function FlacSheet({ song, onClose }: { song: FlacSong; onClose: () => void }) {
  const [data, setData] = useState<{ check: FlacCheck; picture: FlacPicture; upgrade: FlacUpgrade } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The sheet listens to the song once; a parent redrawing with a new onClose mustn't start it again.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let alive = true;
    api.songCheck(song.id).then((d) => alive && setData(d), (e) => alive && setFailed((e as Error).message));
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close.current(); };
    window.addEventListener("keydown", onKey);
    return () => { alive = false; window.removeEventListener("keydown", onKey); };
  }, [song.id]);

  async function act(what: "better" | "keep") {
    setBusy(true);
    try {
      if (what === "better") { await api.findBetter(song.id); toast("Looking for a better copy"); setData((d) => d && { ...d, upgrade: "looking" }); }
      else { await api.keepCopy(song.id); toast("Keeping this copy"); setData((d) => d && { ...d, upgrade: "kept" }); }
      await refreshLibrary();
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  }

  return createPortal(
    <div className="activity-layer" onClick={onClose}>
      <aside className="activity flac-sheet" role="dialog" aria-label={`FLAC check of ${song.title}`} onClick={(event) => event.stopPropagation()}>
        <header className="activity-head">
          <div>
            <h2>FLAC check</h2>
            <p><AlbumLink id={song.albumId} title={song.title} onClick={onClose} /> · <ArtistLink name={song.artist} onClick={onClose} /></p>
          </div>
          <button type="button" className="icon round" aria-label="Close" onClick={onClose}><I.Back style={{ rotate: "180deg" }} /></button>
        </header>
        <div className="activity-body">
          {!data && !failed && <div className="copies-wait"><span className="pulse" aria-hidden />Listening to the song. This takes a few seconds.</div>}
          {failed && <div className="copies-wait">{failed}</div>}
          {data && (
            <>
              <div className={`flac-verdict ${data.check.verdict}`}>
                <strong>{HEADLINE[data.check.verdict]}</strong>
                <p>{data.check.note}.</p>
                {flagged(data.check.verdict) && UPGRADE[data.upgrade] && <p>{UPGRADE[data.upgrade]}</p>}
              </div>
              <Spectrogram picture={data.picture} check={data.check} />
              {flagged(data.check.verdict) && (
                <div className="waiting-actions">
                  {data.upgrade !== "looking" && data.check.verdict !== "upsampled" && (
                    <button type="button" className="ghost small" disabled={busy} onClick={() => void act("better")}>Find a better copy</button>
                  )}
                  {data.upgrade !== "kept" && <button type="button" className="ghost small" disabled={busy} onClick={() => void act("keep")}>Keep this copy</button>}
                  <Link to={albumPath(song.albumId)} className="text-button" onClick={onClose}>Open the album</Link>
                </div>
              )}
              <p className="set-note">The check only ever warns. Some real recordings have no high end at all, and FLACs made from very high-quality MP3 or AAC files can look genuine.</p>
            </>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

// ---------- Settings, FLAC check ----------

export function FlacSettings({ Row }: { Row: (p: { title: string; detail?: ReactNode; children?: ReactNode }) => ReactElement }) {
  const [data, setData] = useState<FlacSummary | null>(null);
  const [open, setOpen] = useState<FlacSummary["flagged"][number] | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try { const next = await api.flacCheck(); if (alive) setData(next); if (alive && next.scan.running) timer = setTimeout(load, 3000); }
      catch { if (alive) timer = setTimeout(load, 10000); }
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [data?.scan.running]);

  async function save(work: () => Promise<FlacSummary>) {
    try { setData(await work()); toast("Saved"); }
    catch (e) { toast((e as Error).message || "Couldn't save that. Try again in a moment."); }
  }

  const c = data?.counts;
  const scanning = data?.scan.running ?? false;
  return (
    <>
      <Row title="Check new music" detail="Lodestar listens to a few seconds of each new FLAC before it joins your stars.">
        <Switch on={data?.on ?? true} label="Check new music" onChange={(on) => void save(() => api.setFlacCheck({ on }))} />
      </Row>
      <Row title="When a song fails" detail={data?.action === "mark"
        ? "The song stays as it is, with a marker so you can see it."
        : "Lodestar looks for a genuine copy. Until it finds one, the song keeps playing from the copy it has."}>
        <Segmented label="When a song fails" value={data?.action ?? "replace"} onChange={(action) => void save(() => api.setFlacCheck({ action }))}
          options={[{ value: "replace", label: "Find a better copy" }, { value: "mark", label: "Just mark it" }]} />
      </Row>
      <Row title="Your library" detail={!c ? "Counting." : scanning
        ? `Checking ${data!.scan.done} of ${plural(data!.scan.total, "song")}. You can leave this page.`
        : [`${c.checked} checked`, c.flagged ? `${c.flagged} flagged` : "", c.unchecked ? `${c.unchecked} not checked yet` : ""].filter(Boolean).join(" · ")}>
        {scanning
          ? <button type="button" className="ghost small" onClick={() => void save(api.stopScan)}>Stop</button>
          : <button type="button" className="ghost small" disabled={!c?.unchecked} onClick={() => void save(api.scanLibrary)}>Check my library</button>}
      </Row>
      {scanning && data && data.scan.total > 0 && (
        <div className="flac-progress" role="progressbar" aria-valuemin={0} aria-valuemax={data.scan.total} aria-valuenow={data.scan.done}>
          <span style={{ width: `${(data.scan.done / data.scan.total) * 100}%` }} />
        </div>
      )}

      <section className="flac-list">
        <h3>Flagged songs {data && data.flagged.length > 0 && <span className="count">{data.flagged.length}</span>}</h3>
        {data && !data.flagged.length && <p className="activity-quiet"><I.Mark size={16} /> Nothing flagged{c?.checked ? "" : " yet"}.</p>}
        {data?.flagged.map((f) => (
          <div key={f.trackId} className="flac-row">
            <Link to={albumPath(f.albumId)} className="flac-row-cover"><Cover src={f.cover} size={120} /></Link>
            <span className="flac-row-text">
              <strong>{f.title}</strong>
              <span><ArtistLink name={f.artist} /> · <AlbumLink id={f.albumId} title={f.album} /></span>
              <span className="flac-row-why">{SHORT[f.check.verdict]}{f.check.cutoffHz && f.check.verdict !== "upsampled" ? ` · stops at ${khz(f.check.cutoffHz)}` : ""}
                {f.upgrade === "looking" ? " · looking for a better copy" : f.upgrade === "none-found" ? " · no better copy found" : f.upgrade === "kept" ? " · kept" : ""}</span>
            </span>
            <button type="button" className="ghost small" onClick={() => setOpen(f)}>See why</button>
          </div>
        ))}
      </section>
      <p className="set-note">To see any song's graph, play it and click its FLAC badge in the player. Only FLACs are checked. It catches FLACs made from MP3s up to 320k, and hi-res files made from CD copies. FLACs made from very high-quality MP3 (V0) or AAC files can look genuine, and it never deletes anything on its own.</p>
      {open && <FlacSheet song={{ id: open.trackId, title: open.title, artist: open.artist, albumId: open.albumId }}
        onClose={() => { setOpen(null); void api.flacCheck().then(setData, () => {}); }} />}
    </>
  );
}

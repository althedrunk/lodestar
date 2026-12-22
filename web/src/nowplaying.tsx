// The full-screen player: big artwork, the controls, what's up next, and the visualiser
// (Aurora, Spectrum or Halo; the same three as the phone app).
import { useEffect, useRef, useState, type RefObject } from "react";
import { getAnalyser, sampleRate } from "./audiofx.ts";
import { AddToButton, Cover, SeekBar } from "./components.tsx";
import { coverAt, duration, qualityLabel } from "./format.ts";
import { QualityBadge } from "./flaccheck.tsx";
import * as I from "./icons.tsx";
import { setTrackStar, useLibrary } from "./library.ts";
import {
  currentOf, cycleRepeat, jumpTo, next, previous, toggle, toggleShuffle, usePlayer,
} from "./player.ts";
import { setPrefs, usePrefs, type VisualiserChoice } from "./prefs.ts";
import { api, type Lyrics as LyricsData, type Track } from "./api.ts";
import { Link, albumPath, artistPath } from "./router.tsx";
import { setNowPlaying, usePhoneLayout } from "./ui.ts";
import { ArtistLink } from "./names.tsx";

function Visualiser({ style, coverRef }: { style: VisualiserChoice; coverRef: RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const analyser = getAnalyser();
    if (!el || !analyser) return;
    const g = el.getContext("2d")!;
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const BANDS = 56;
    const level = new Float32Array(BANDS);
    // Log-spaced bands from 30 Hz to 16 kHz, so bass and treble get fair room.
    const hzPerBin = sampleRate() / 2 / bins.length;
    const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.max(1, Math.round((30 * (16000 / 30) ** (i / BANDS)) / hzPerBin)));
    let frame = 0;
    let energy = 0;
    // The Halo follows the beat: how far the bass jumps above its own recent level.
    let bassNow = 0;
    let bassUsual = 0;

    const draw = () => {
      frame = requestAnimationFrame(draw);
      const dpr = Math.min(2, devicePixelRatio || 1);
      const W = el.clientWidth, H = el.clientHeight;
      if (el.width !== Math.round(W * dpr)) { el.width = Math.round(W * dpr); el.height = Math.round(H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      analyser.getByteFrequencyData(bins);
      for (let b = 0; b < BANDS; b++) {
        let sum = 0, n = 0;
        for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) { sum += bins[k] ?? 0; n++; }
        const v = (sum / n / 255) ** 1.6;
        level[b] += (v - level[b]) * (v > level[b] ? 0.45 : 0.08);
        if (b === 1) bassNow = 0;
        if (b >= 1 && b <= 4) bassNow += v / 4;
      }
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#8CC8FF";
      const layer = (scale: number, alpha: number, offset: number) => {
        g.beginPath();
        g.moveTo(0, H);
        const step = W / (BANDS - 1);
        let px = 0, py = H - level[0] * H * scale - offset;
        g.lineTo(px, py);
        for (let b = 1; b < BANDS; b++) {
          const x = b * step, y = H - level[b] * H * scale - offset;
          g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
          px = x; py = y;
        }
        g.lineTo(W, py);
        g.lineTo(W, H);
        g.closePath();
        const fill = g.createLinearGradient(0, H * (1 - scale), 0, H);
        fill.addColorStop(0, accent);
        fill.addColorStop(1, "transparent");
        g.globalAlpha = alpha;
        g.fillStyle = fill;
        g.fill();
      };
      // Spectrum: rounded bars rising from the bottom, each fading towards its foot.
      const bars = () => {
        const gutter = 24, slot = (W - gutter * 2) / BANDS, bar = slot * 0.58, floor = 3;
        for (let b = 0; b < BANDS; b++) {
          const h = floor + level[b] * (H - floor) * 0.92;
          const x = gutter + b * slot + (slot - bar) / 2;
          const fill = g.createLinearGradient(0, H - h, 0, H);
          fill.addColorStop(0, accent);
          fill.addColorStop(1, "transparent");
          g.globalAlpha = 0.5;
          g.fillStyle = fill;
          g.beginPath();
          g.roundRect(x, H - h, bar, h, [bar / 2, bar / 2, 0, 0]);
          g.fill();
        }
      };
      if (style === "aurora") {
        layer(0.95, 0.16, 0);
        layer(0.7, 0.28, 0);
      } else if (style === "spectrum") {
        bars();
      }
      g.globalAlpha = 1;
      // Halo: a glow behind the artwork (CSS reads --glow). It rests at a level set by how loud
      // the music is, and flares on each kick: the bass jumping above its own recent level.
      let mean = 0;
      for (let b = 0; b < BANDS; b++) mean += level[b] / BANDS;
      bassUsual += (bassNow - bassUsual) * 0.03;
      // Gentle on purpose: it swells and settles rather than flashing.
      const kick = Math.max(0, Math.min(1, (bassNow - bassUsual * 1.05) * 5));
      const want = Math.min(1, Math.min(0.45, mean * 1.3) + kick * 0.6);
      energy += (want - energy) * (want > energy ? 0.2 : 0.06);
      coverRef.current?.style.setProperty("--glow", style === "halo" ? energy.toFixed(3) : "0");
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      coverRef.current?.style.removeProperty("--glow");
    };
  }, [coverRef, style]);

  return <canvas ref={canvas} className={`aurora vis-${style}`} aria-hidden />;
}

// The words, with the line being sung lit and kept in the middle. Lyrics without timings scroll
// gently through the song instead.
function Lyrics({ track }: { track: Track }) {
  const time = usePlayer((s) => s.time);
  const [lyrics, setLyrics] = useState<LyricsData | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setLyrics(undefined); setFailed(false);
    api.lyrics(track).then((l) => { if (live) setLyrics(l); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [track.id]);
  const synced = lyrics?.synced ?? null;
  const lines = synced ? synced.map((l) => l.text) : (lyrics?.plain?.split("\n") ?? []);
  // Shown a touch early, so the line is up as it's sung.
  const ms = time * 1000 + 300;
  let current = -1;
  if (synced) for (let i = 0; i < synced.length && synced[i].at <= ms; i++) current = i;
  const length = (track.durationS ?? 0) * 1000;
  const follow = synced ? current : lines.length && length ? Math.floor((ms / length) * lines.length) : -1;
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${Math.max(0, follow)}"]`);
    const parent = box.current;
    if (el && parent && follow >= 0) parent.scrollTo({ top: el.offsetTop - parent.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [follow, lines.length]);

  const message = failed ? "Couldn't get the lyrics just now."
    : lyrics === undefined ? "Finding the lyrics…"
    : lyrics === null || lines.length === 0 ? (lyrics?.instrumental ? "Instrumental" : "No lyrics found for this song.")
    : null;
  if (message) return <div className="np-lyrics empty">{message}</div>;
  return (
    <div className={`np-lyrics ${synced ? "synced" : "plain"}`} ref={box} aria-live="off">
      {lines.map((line, i) => (
        <p key={i} data-line={i} className={synced ? (i === current ? "now" : i < current ? "past" : "") : ""}>{line.trim() || "♪"}</p>
      ))}
    </div>
  );
}

export function NowPlaying() {
  const track = usePlayer(currentOf);
  const playing = usePlayer((s) => s.playing);
  const time = usePlayer((s) => Math.floor(s.time));
  const length = usePlayer((s) => Math.floor(s.duration));
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const order = usePlayer((s) => s.order);
  const pos = usePlayer((s) => s.pos);
  const queue = usePlayer((s) => s.queue);
  const upNext = order.slice(pos + 1, pos + 6).map((i, k) => ({ track: queue[i], pos: pos + 1 + k }));
  const library = useLibrary();
  const prefs = usePrefs();
  const phone = usePhoneLayout();
  const coverRef = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setNowPlaying(false); };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("locked");
    return () => { window.removeEventListener("keydown", onKey); document.body.classList.remove("locked"); };
  }, []);

  useEffect(() => { if (!track) setNowPlaying(false); }, [track]);
  if (!track) return null;

  const starred = library.starred.has(track.id);
  const quality = qualityLabel(track.quality);
  const shown = scrub ?? time;
  // On a phone-sized screen the website leaves the visualiser out: the Android app has its own.
  // Otherwise the Visualiser setting alone decides; Off is how you do without it.
  const showVisualiser = prefs.visualiser !== "off" && !phone;
  const close = () => setNowPlaying(false);

  return (
    <div className="np" role="dialog" aria-modal="true" aria-label="Now playing">
      <div className="np-backdrop" style={{ backgroundImage: `url(${coverAt(track.cover, 250)})` }} />
      {showVisualiser && <Visualiser style={prefs.visualiser} coverRef={coverRef} />}
      <header className="np-top">
        <button type="button" className="icon round" aria-label="Close" onClick={close}><I.Back style={{ rotate: "-90deg" }} /></button>
        <span className="np-from">{track.state === null ? "30-second preview" : <>Playing from <Link to={albumPath(track.albumId)} onClick={close}>{track.album}</Link></>}</span>
        <span className="np-top-actions">
          <button type="button" className={`icon round ${prefs.lyrics ? "lit" : ""}`} aria-pressed={prefs.lyrics}
            aria-label={prefs.lyrics ? "Hide lyrics" : "Show lyrics"} title={prefs.lyrics ? "Hide lyrics" : "Show lyrics"}
            onClick={() => setPrefs({ lyrics: !prefs.lyrics })}><I.Lyrics /></button>
          <Link to="/settings#sound" className="icon round" aria-label="Sound settings" onClick={close}><I.Sliders /></Link>
        </span>
      </header>
      <div className="np-body">
        <div className="np-art" ref={coverRef} key={track.id}>
          <Cover src={track.cover} size={1000} alt={`${track.album ?? track.title} cover`} />
        </div>
        <div className="np-side">
          <div className="np-title-row">
            <div className="np-titles">
              <h2 key={track.id}>{track.title}</h2>
              <p>
                <ArtistLink id={track.artistId} name={track.artist} onClick={close} />
                {track.album && track.albumId && <> · <Link to={albumPath(track.albumId)} onClick={close}>{track.album}</Link></>}
              </p>
            </div>
            <button type="button" className={`icon star big ${starred ? "on" : ""}`} aria-pressed={starred}
              aria-label={starred ? `Remove ${track.title} from your stars` : `Add ${track.title} to your stars`}
              onClick={() => void setTrackStar(track.id, !starred).catch(() => {})}><I.Star size={22} filled={starred} /></button>
            {starred && <AddToButton track={track} className="big always" />}
          </div>
          <div className="np-progress">
            <SeekBar className="np-bar" time={time} length={length} scrub={scrub} setScrub={setScrub} />
            <div className="np-times"><span>{duration(shown)}</span>{quality && <QualityBadge song={track} format={track.quality?.format} text={quality.long} title={quality.long} />}<span>{duration(length)}</span></div>
          </div>
          <div className="np-controls">
            <button type="button" className={`icon ${shuffle ? "lit" : ""}`} aria-pressed={shuffle} aria-label="Shuffle" onClick={toggleShuffle}><I.Shuffle size={22} /></button>
            <button type="button" className="icon bright big" aria-label="Previous" onClick={previous}><I.Prev size={28} /></button>
            <button type="button" className="play huge" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>{playing ? <I.Pause size={26} /> : <I.Play size={26} />}</button>
            <button type="button" className="icon bright big" aria-label="Next" onClick={() => next()}><I.Next size={28} /></button>
            <button type="button" className={`icon ${repeat !== "off" ? "lit" : ""}`} aria-label={`Repeat: ${repeat}`} onClick={cycleRepeat}><I.Repeat size={22} one={repeat === "one"} /></button>
          </div>
          {prefs.lyrics && <Lyrics track={track} />}
          {!prefs.lyrics && upNext.length > 0 && (
            <div className="np-next">
              <h3>Up next</h3>
              <ol>
                {upNext.map(({ track: t, pos: at }) => (
                  <li key={`${t.id}-${at}`}>
                    <button type="button" onClick={() => jumpTo(at)}>
                      <Cover src={t.cover} size={120} />
                      <span><span className="np-next-title">{t.title}</span><span className="np-next-sub">{t.artist}</span></span>
                      <span className="np-next-time">{duration(t.durationS)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

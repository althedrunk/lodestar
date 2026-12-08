// The Activity panel: what Lodestar is doing in the background to make starred music ready.
// Opened from the pulse icon in the top bar; refreshes every few seconds while open.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Activity, type ActivityStage, type StageName } from "./api.ts";
import { Cover } from "./components.tsx";
import * as I from "./icons.tsx";
import { Link, albumPath } from "./router.tsx";
import { plural } from "./format.ts";
import { AlbumLink, ArtistLink } from "./names.tsx";

const STEPS: { key: StageName[]; label: string }[] = [
  { key: ["setup", "waiting", "paused", "searching"], label: "Search" },
  { key: ["found"], label: "Found" },
  { key: ["importing"], label: "Import" },
  { key: ["checking"], label: "Check" },
];

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const sizeText = (bytes?: number | null) => !bytes ? null : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
const formatText = (s: ActivityStage) => s.format === "flac" ? (s.hires ? "Hi-Res FLAC" : "FLAC") : s.format ? s.format.toUpperCase() : null;

function untilText(at: number) {
  const minutes = Math.max(1, Math.round((at - Date.now()) / 60000));
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.round(minutes / 60)} h`;
}

export function stageLine(s: ActivityStage): string {
  switch (s.stage) {
    case "setup": return "Waiting for Lodestar to be connected. You can do that in Settings, under Connections";
    case "waiting": return "Waiting for a free slot";
    case "paused": return "Couldn't search just now; trying again shortly";
    case "searching": return "Searching for a copy";
    case "found": return "Found a copy, sending it to import";
    case "importing": return s.progress && s.progress > 0 && s.progress < 100 ? `Importing · ${Math.round(s.progress)}%` : "Importing";
    case "checking": return "Checking the songs match";
    case "retrying": return "That copy didn't have everything; trying another";
  }
}

function Steps({ stage }: { stage: ActivityStage }) {
  const at = stage.stage === "retrying" ? 0 : STEPS.findIndex((s) => s.key.includes(stage.stage));
  return (
    <ol className="steps" aria-label="Progress">
      {STEPS.map((step, i) => (
        <li key={step.label} className={i < at ? "done" : i === at ? "step-now" : ""}>
          <span className="step-dot" aria-hidden />{step.label}
          {i === at && stage.stage === "importing" && stage.progress != null && (
            <span className="step-bar" style={{ ["--pct" as string]: `${Math.min(100, stage.progress)}%` }} aria-hidden />
          )}
        </li>
      ))}
    </ol>
  );
}

export function ActivityPanel({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<Activity | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const load = async () => {
      try { const next = await api.activity(); if (alive) { setData(next); setFailed(false); } }
      catch { if (alive) setFailed(true); }
      if (alive) timer = setTimeout(load, 3000);
    };
    void load();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [onClose]);
  const working = data?.working.filter((w) => !w.later) ?? [];
  const later = data?.working.filter((w) => w.later) ?? [];
  const needsYou = data?.importsNeedingYou ?? 0;

  return createPortal(
    <div className="activity-layer" onClick={onClose}>
      <aside className="activity" role="dialog" aria-label="Activity" onClick={(event) => event.stopPropagation()}>
        <header className="activity-head">
          <div>
            <h2>Activity</h2>
            <p>What Lodestar is doing in the background.</p>
          </div>
          <button type="button" className="icon round" aria-label="Close" onClick={onClose}><I.Back style={{ rotate: "180deg" }} /></button>
        </header>

        {!data && !failed && <div className="activity-empty"><span className="pulse" aria-hidden /> Loading</div>}
        {failed && !data && <div className="activity-empty">Couldn't load activity. Trying again…</div>}

        {data && (
          <div className="activity-body">
            {needsYou > 0 && (
              <Link to="/import" className="needs-you-link" onClick={onClose}>
                <span className="pulse" aria-hidden />
                <span>{needsYou === 1 ? "1 import needs you" : `${needsYou} imports need you`}: say which album it is.</span>
                <I.Forward size={16} />
              </Link>
            )}
            <section>
              <h3>In progress</h3>
              {working.length === 0 && <p className="activity-quiet"><I.Mark size={16} /> All quiet. Everything you've starred is ready.</p>}
              {working.map((w) => (
                <article key={w.albumId} className="job">
                  <div className="job-top stretch-box">
                    <Cover src={w.cover} size={120} />
                    <span className="job-text">
                      <Link to={albumPath(w.albumId)} className="stretch" onClick={onClose}><strong>{w.title}</strong></Link>
                      <span><ArtistLink name={w.artist} onClick={onClose} /> · {plural(w.songs, "song")}{w.tried > 0 ? ` · try ${w.tried + (w.stage?.stage === "retrying" ? 1 : 0)}` : ""}</span>
                    </span>
                  </div>
                  {w.stage && <Steps stage={w.stage} />}
                  {w.stage && <p className="job-line"><span className="pulse" aria-hidden />{stageLine(w.stage)}</p>}
                  {w.stage?.release && (
                    <p className="job-detail">
                      <code>{w.stage.release}</code>
                      <span>{[w.stage.indexer && `from ${w.stage.indexer}`, formatText(w.stage), sizeText(w.stage.size)].filter(Boolean).join(" · ")}</span>
                    </p>
                  )}
                </article>
              ))}
            </section>

            {later.length > 0 && (
              <section>
                <h3>Trying again later</h3>
                {later.map((w) => (
                  <div key={w.albumId} className="job later stretch-box">
                    <span className="job-top">
                      <Cover src={w.cover} size={120} />
                      <span className="job-text">
                        <Link to={albumPath(w.albumId)} className="stretch" onClick={onClose}><strong>{w.title}</strong></Link>
                        <span><ArtistLink name={w.artist} onClick={onClose} /> · {w.later?.note ?? "Not found yet"} · next try {untilText(w.later!.retryAt)}</span>
                      </span>
                    </span>
                  </div>
                ))}
              </section>
            )}

            <section>
              <h3>Log</h3>
              {data.events.length === 0 && <p className="activity-quiet">Nothing yet.</p>}
              <ol className="log">
                {data.events.map((e, i) => (
                  <li key={`${e.at}-${i}`} className={e.kind}>
                    <time>{clock(e.at)}</time>
                    <span className="log-dot" aria-hidden />
                    <span className="log-text"><strong><AlbumLink id={e.albumId} title={e.title} onClick={onClose} /></strong>{e.artist ? <> · <ArtistLink name={e.artist} onClick={onClose} /></> : ""}<br />{e.text}</span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </aside>
    </div>,
    document.body,
  );
}

// What a guest sees after scanning the code on the TV: what's playing there, a search of the
// songs that are ready, and what's up next. No account and nothing to install. It only talks to
// /api/guest (server/src/guests.ts), which decides what a guest may do; this page just asks.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import * as I from "../icons.tsx";
import { toast, useToasts } from "../toast.ts";

interface Song { id: string; title: string; artist: string; album?: string | null; cover: string | null }
interface Queued extends Song { by: string | null; mine: boolean }
interface Now { name: string; connected: boolean; playing: boolean; track: Queued | null; upNext: Queued[]; left: number }

class Ended extends Error {}

async function ask<T>(path: string, method = "GET", body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/guest${path}`, {
      method, credentials: "same-origin",
      ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
    });
  } catch {
    throw new Error("Can't reach Lodestar. Check your connection.");
  }
  const reply = await response.json().catch(() => ({})) as { error?: string; ended?: boolean };
  if (reply.ended) throw new Ended(reply.error);
  if (!response.ok) throw new Error(reply.error || "Something went wrong. Try again.");
  return reply as T;
}

// The code's token, and the name you gave last time. Private windows may refuse to keep either.
const token = () => location.hash.slice(1);
const keep = (key: string, value: string) => { try { localStorage.setItem(`lodestar.guest.${key}`, value); } catch { /* private mode */ } };
const kept = (key: string) => { try { return localStorage.getItem(`lodestar.guest.${key}`) ?? ""; } catch { return ""; } };

export function GuestPage() {
  const [now, setNow] = useState<Now | null>(null);
  const [stage, setStage] = useState<"checking" | "name" | "in" | "ended">("checking");

  const enter = (view: Now) => { setNow(view); setStage("in"); };
  useEffect(() => {
    document.title = "Add a song · Lodestar";
    const open = () => {
      // Back again with the same code: straight in, as who you were.
      if (kept("token") !== token() && token()) return setStage("name");
      ask<Now>("/now").then(enter, (e) => setStage(e instanceof Ended ? (token() ? "name" : "ended") : "name"));
    };
    open();
    // Scanning a newer code while this page is still open.
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);

  return (
    <>
      {stage === "checking" && <div className="boot" aria-busy="true" />}
      {stage === "name" && <NameCard onIn={enter} onEnded={() => setStage("ended")} />}
      {stage === "ended" && <EndedCard />}
      {stage === "in" && now && <Queue now={now} setNow={setNow} onEnded={() => setStage("ended")} />}
      <Messages />
    </>
  );
}

function Messages() {
  return <div className="toasts guest-toasts" aria-live="polite">{useToasts().map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>;
}

function NameCard({ onIn, onEnded }: { onIn: (view: Now) => void; onEnded: () => void }) {
  const [name, setName] = useState(() => kept("name"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const view = await ask<Now>("/join", "POST", { token: token(), name });
      keep("name", name.trim());
      keep("token", token());
      onIn(view);
    } catch (e) {
      if (e instanceof Ended) return onEnded();
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <div className="signin-glow" aria-hidden />
      <form className="signin-card" onSubmit={submit}>
        <span className="signin-mark"><I.Mark size={40} /></span>
        <h1>Add a song</h1>
        <p>Pick what plays next on the TV.</p>
        <label className="field">
          <span>Your name (optional)</span>
          <input value={name} maxLength={24} autoComplete="given-name" enterKeyHint="go" onChange={(event) => setName(event.target.value)} />
        </label>
        <p className="guest-hint">It shows on the TV next to the songs you add.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="play-big wide" disabled={busy}>{busy ? "Joining" : "Start adding"}</button>
      </form>
    </main>
  );
}

function EndedCard() {
  return (
    <main className="signin">
      <div className="signin-glow" aria-hidden />
      <div className="signin-card">
        <span className="signin-mark"><I.Mark size={40} /></span>
        <h1>This link has ended</h1>
        <p>If the TV is still showing a code, scan it to carry on.</p>
      </div>
    </main>
  );
}

function Art({ src, size, className }: { src: string | null; size: 120 | 500; className: string }) {
  const hash = src?.match(/dzcdn\.net\/images\/cover\/([0-9a-f]{32})\//)?.[1];
  const [failed, setFailed] = useState(false);
  if (!hash || failed) return <span className={`cover empty ${className}`}><I.Mark size={size === 500 ? 32 : 20} /></span>;
  return <img className={`cover ${className}`} src={`/api/guest/art/${hash}/${size}`} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function Queue({ now, setNow, onEnded }: { now: Now; setNow: (view: Now) => void; onEnded: () => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ q: string; songs: Song[] } | null>(null);
  const [ideas, setIdeas] = useState<Song[]>([]);
  // Songs just added, ticked straight away: the TV takes a moment to say it has them.
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const q = text.trim();

  const failed = useCallback((e: unknown) => {
    if (e instanceof Ended) onEnded(); else toast((e as Error).message);
  }, [onEnded]);

  // What's on the TV, every few seconds while you're looking at the page.
  const look = useCallback(() => ask<Now>("/now").then(setNow, (e) => { if (e instanceof Ended) onEnded(); }), [setNow, onEnded]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void look(); }, 4000);
    const back = () => { if (!document.hidden) void look(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [look]);

  useEffect(() => { ask<{ songs: Song[] }>("/songs").then((r) => setIdeas(r.songs), () => {}); }, []);
  useEffect(() => {
    if (!q) return setFound(null);
    let stale = false;
    const timer = setTimeout(() => {
      ask<{ songs: Song[] }>(`/songs?q=${encodeURIComponent(q)}`).then((r) => { if (!stale) setFound({ q, songs: r.songs }); }, (e) => { if (!stale) failed(e); });
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [q, failed]);

  async function change(song: Song, add: boolean) {
    if (busy) return;
    setBusy(song.id);
    const mark = (on: boolean) => setSent((s) => { const n = new Set(s); if (on) n.add(song.id); else n.delete(song.id); return n; });
    try {
      setNow(await ask<Now>(`/songs/${encodeURIComponent(song.id)}`, add ? "POST" : "DELETE"));
      mark(add);
      toast(add ? `Added ${song.title}` : `Took out ${song.title}`);
      if (add) setTimeout(() => mark(false), 6000);
      setTimeout(() => void look(), 1200);
    } catch (e) {
      failed(e);
    } finally {
      setBusy(null);
    }
  }

  const queued = new Set(now.upNext.filter((t) => t.by).map((t) => t.id));
  const row = (song: Song) => {
    const added = sent.has(song.id) || queued.has(song.id);
    const playing = now.track?.id === song.id;
    return (
      <li key={song.id} className="guest-row">
        <Art src={song.cover} size={120} className="thumb" />
        <span className="what"><span className="title">{song.title}</span><span className="sub">{song.artist}</span></span>
        {playing ? <span className="guest-state">Playing</span> : (
          <button type="button" className={`guest-add ${added ? "on" : ""}`} disabled={added || busy !== null} aria-label={added ? `${song.title} is in the queue` : `Add ${song.title}`} onClick={() => void change(song, true)}>
            {added ? <I.Tick size={18} /> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>}
          </button>
        )}
      </li>
    );
  };

  return (
    <main className="guest">
      <header className="guest-now">
        <Art key={now.track?.cover} src={now.track?.cover ?? null} size={500} className="guest-cover" />
        <div className="what">
          <span className="guest-label">{!now.connected ? "TV not connected" : !now.track ? "On the TV" : now.playing ? "Playing now" : "Paused"}</span>
          <strong className="title">{now.track?.title ?? "Nothing playing yet"}</strong>
          <span className="sub">{now.track ? [now.track.artist, now.track.by && `added by ${now.track.by}`].filter(Boolean).join(" · ") : "Add a song to start things off."}</span>
        </div>
      </header>

      <form className="search guest-search" role="search" onSubmit={(event) => { event.preventDefault(); box.current?.blur(); }}>
        <I.Search size={18} />
        <input ref={box} type="search" value={text} placeholder="Song, artist or album" aria-label="Find a song" autoComplete="off" enterKeyHint="search"
          onChange={(event) => setText(event.target.value)} />
      </form>
      {now.left === 0 && <p className="guest-hint">You've got plenty waiting for now. You can add more once one has played.</p>}

      {q ? (
        <section aria-live="polite">
          {found && (found.songs.length ? <ul className="tracks">{found.songs.map(row)}</ul>
            : <p className="guest-none">Nothing here called “{found.q}”. Only songs already in this Lodestar can be added.</p>)}
        </section>
      ) : (
        <>
          {now.upNext.length > 0 && (
            <section>
              <h2>Up next</h2>
              <ul className="tracks">
                {now.upNext.slice(0, 8).map((t, i) => (
                  <li key={`${i}:${t.id}`} className="guest-row">
                    <Art src={t.cover} size={120} className="thumb" />
                    <span className="what"><span className="title">{t.title}</span><span className="sub">{t.artist}{t.by && <> · <b>{t.mine ? "added by you" : `added by ${t.by}`}</b></>}</span></span>
                    {t.mine && <button type="button" className="icon" disabled={busy !== null} aria-label={`Take out ${t.title}`} onClick={() => void change(t, false)}><I.Close /></button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {ideas.length > 0 && <section><h2>A few ideas</h2><ul className="tracks">{ideas.map(row)}</ul></section>}
        </>
      )}
    </main>
  );
}

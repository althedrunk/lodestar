// Import → Listening history: bring in what you played on Spotify, Last.fm or ListenBrainz so
// Stats covers it too. History only: nothing is starred. Laid out like the Music tab: a drop
// area with the steps beside it, then accounts, then what you've imported.
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { api, type History, type HistoryImport, type HistorySource } from "./api.ts";
import { ago } from "./format.ts";
import * as I from "./icons.tsx";
import { Link } from "./router.tsx";
import { toast } from "./toast.ts";

const SOURCE_NAME: Record<HistorySource, string> = { spotify: "Spotify", lastfm: "Last.fm", listenbrainz: "ListenBrainz" };
const count = (n: number) => n.toLocaleString("en-GB");
const listens = (n: number) => `${count(n)} listen${n === 1 ? "" : "s"}`;
const monthYear = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { month: "short", year: "numeric" });

function SpotifyDrop({ disabled, onStarted }: { disabled: boolean; onStarted: () => void }) {
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function send(files: File[]) {
    const usable = files.filter((f) => /\.(zip|json)$/i.test(f.name));
    if (!usable.length) { toast("Choose the zip from Spotify, or the JSON files inside it"); return; }
    for (const file of usable) {
      setSending(file.name);
      try { await api.importSpotify(file); onStarted(); }
      catch (e) { toast((e as Error).message); }
    }
    setSending(null);
  }
  const onDrop = (event: DragEvent) => { event.preventDefault(); setOver(false); if (!disabled && !sending) void send([...event.dataTransfer.files]); };

  return (
    <div className={`dropzone ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <span className="dropzone-icon" aria-hidden><I.Clock size={28} /></span>
      {sending ? (
        <>
          <strong>Reading your Spotify data</strong>
          <span className="dropzone-busy"><span className="pulse" aria-hidden /><code>{sending}</code></span>
        </>
      ) : (
        <>
          <strong>Drop your Spotify data here</strong>
          <span>The zip Spotify emails you, or the JSON files inside it</span>
          <button type="button" className="ghost small" disabled={disabled} onClick={() => input.current?.click()}>Choose file</button>
        </>
      )}
      <input ref={input} type="file" accept=".zip,.json,application/zip,application/json" multiple hidden
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void send(files); }} />
    </div>
  );
}

// One row per account, like Settings: one click if it's already connected for scrobbling,
// otherwise it opens to ask who you are.
function AccountRow({ source, saved, disabled, onStarted }: {
  source: "lastfm" | "listenbrainz"; saved: { user: string | null } | null; disabled: boolean; onStarted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const savedUser = saved?.user ?? null;
  const needsKey = source === "lastfm" && !saved;
  const name = SOURCE_NAME[source];

  async function start(who: string) {
    setBusy(true); setProblem(null);
    try {
      if (source === "lastfm") await api.importLastfm(who, key); else await api.importListenBrainz(who);
      setOpen(false); setKey("");
      onStarted();
    } catch (e) {
      setProblem((e as Error).message);
      setOpen(true);
    } finally { setBusy(false); }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); void start(user.trim()); };

  return (
    <div className={`connection ${open ? "open" : ""}`}>
      <div className="set-row">
        <div className="set-row-text">
          <span className="set-row-title">{name}</span>
          <span className="set-row-detail">
            {savedUser ? <>Every listen on <strong className="hist-who">{savedUser}</strong>'s profile. You're connected for scrobbling.</>
              : source === "lastfm" ? "Every scrobble on your Last.fm profile." : "Every listen on your ListenBrainz profile."}
          </span>
          {problem && !open && <span className="set-row-detail hint-line is-wrong" role="alert">{problem}</span>}
        </div>
        {!open && (
          <div className="set-row-control">
            <button type="button" className="ghost small" disabled={disabled || busy}
              onClick={() => (savedUser ? void start(savedUser) : setOpen(true))}>
              {busy ? <><span className="pulse" aria-hidden />Checking</> : "Import"}
            </button>
          </div>
        )}
      </div>
      {open && (
        <div className="connection-edit">
          <form className="connect-form hist-form" onSubmit={submit} noValidate>
            <div className="field">
              <span className="field-top"><label htmlFor={`${id}-user`}>{name} username</label></span>
              <span className="field-input">
                <input id={`${id}-user`} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
              </span>
            </div>
            {needsKey && (
              <div className="field">
                <span className="field-top"><label htmlFor={`${id}-key`}>API key</label></span>
                <span className="field-input">
                  <input id={`${id}-key`} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-key-hint`} />
                </span>
                <span id={`${id}-key-hint`} className="hint-line">Make one free at <a href="https://www.last.fm/api/account/create" target="_blank" rel="noreferrer">last.fm/api/account/create</a>. Only the key is needed.</span>
              </div>
            )}
            {problem && <p className="connect-result bad" role="alert">{problem}</p>}
            <div className="connect-actions">
              <button type="submit" className="play-big small" disabled={busy || disabled || !user.trim() || (needsKey && !key.trim())}>
                {busy ? <><span className="pulse" aria-hidden />Checking</> : `Import from ${name}`}
              </button>
              <button type="button" className="ghost small quiet" disabled={busy} onClick={() => { setOpen(false); setProblem(null); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function ImportRow({ item, onRemoved }: { item: HistoryImport; onRemoved: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const span = item.firstAt && item.lastAt ? `${monthYear(item.firstAt)} to ${monthYear(item.lastAt)}` : null;
  const outcome = item.status === "reading"
    ? <>{item.note ?? "Reading"}{item.added ? ` · ${count(item.added)} so far` : ""}</>
    : item.status === "failed"
      ? <span className="hist-warn">{item.note}{item.added ? ` ${listens(item.added)} were added before it stopped.` : ""}</span>
      : <>{listens(item.added)}{span ? `, ${span}` : ""}
          {item.duplicates ? ` · ${count(item.duplicates)} already there` : ""}
          {item.ignored ? ` · ${count(item.ignored)} left out` : ""}</>;

  async function remove() {
    setBusy(true);
    try { await api.removeHistoryImport(item.id); toast("Taken back out"); onRemoved(); }
    catch (e) { toast((e as Error).message); setBusy(false); }
  }

  return (
    <li className={`recent-row hist-row ${item.status}`}>
      <span className="hist-tile" aria-hidden>{item.status === "reading" ? <span className="pulse" /> : <I.Clock size={18} />}</span>
      <span className="recent-text">
        <span className="hist-title">{SOURCE_NAME[item.source]} <span>{item.label}</span></span>
        {asking
          ? <span className="hist-ask">{item.added ? `Take ${listens(item.added)} back out of your history?` : "Remove it from this list?"}</span>
          : <span>{outcome}</span>}
      </span>
      <span className="hist-end">
        {asking ? (
          <>
            <button type="button" className="ghost small lit" disabled={busy} onClick={() => void remove()}>Remove</button>
            <button type="button" className="ghost small quiet" onClick={() => setAsking(false)}>Keep</button>
          </>
        ) : (
          <>
            <time>{ago(item.at)}</time>
            {item.status !== "reading" && <button type="button" className="text-button" onClick={() => setAsking(true)}>Remove</button>}
          </>
        )}
      </span>
    </li>
  );
}

export function HistoryPanel() {
  const [data, setData] = useState<History | null>(null);
  const load = useCallback(async () => { try { setData(await api.history()); } catch { /* keep what we had */ } }, []);
  const reading = Boolean(data?.imports.some((i) => i.status === "reading"));
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), reading ? 2000 : 30000);
    return () => clearInterval(timer);
  }, [load, reading]);
  const started = () => { toast("Importing your history"); void load(); };
  const total = Object.values(data?.totals ?? {}).reduce((a, b) => a + b, 0);

  return (
    <>
      <p className="import-lede">Bring in what you've played elsewhere, so <Link to="/stats">Stats</Link> covers your whole history. It's history only: nothing gets starred.</p>

      <div className="import-top">
        <SpotifyDrop disabled={reading} onStarted={started} />
        <ol className="how">
          <li><span>1</span><div><strong>Ask Spotify for your data</strong><p>On Spotify's website, open your account's Privacy settings and ask for your <em>Extended streaming history</em>. It covers every year and arrives by email within 30 days.</p></div></li>
          <li><span>2</span><div><strong>Drop the zip here</strong><p>Podcasts and anything played for under 30 seconds are left out.</p></div></li>
          <li><span>3</span><div><strong>It joins your Stats</strong><p>A listen two places both know about, like Spotify scrobbling to Last.fm, is counted once.</p></div></li>
        </ol>
      </div>

      <section className="import-section">
        <h2>From your accounts</h2>
        <div className="hist-accounts">
          <AccountRow source="lastfm" saved={data?.accounts.lastfm ?? null} disabled={reading} onStarted={started} />
          <AccountRow source="listenbrainz" saved={data?.accounts.listenbrainz ?? null} disabled={reading} onStarted={started} />
        </div>
      </section>

      <section className="import-section">
        <div className="section-head">
          <h2>Recent</h2>
          {total > 0 && <Link to="/stats" className="section-link">{listens(total)} in your history<I.Forward size={14} /></Link>}
        </div>
        {reading && <p className="hist-note">One import runs at a time. You can leave this page; it carries on.</p>}
        {!data && <p className="activity-quiet"><span className="pulse" aria-hidden />Loading</p>}
        {data && !data.imports.length && <p className="activity-quiet">Nothing imported yet.</p>}
        {data && data.imports.length > 0 && <ol className="recent">{data.imports.map((i) => <ImportRow key={i.id} item={i} onRemoved={() => void load()} />)}</ol>}
      </section>
    </>
  );
}

// The first visit: a welcome, creating your account, connecting InfiniDysk and Prowlarr, then
// starring a few favourites. An install whose account exists but isn't connected yet starts at
// the connection steps and finishes after them.
import { useEffect, useState, type FormEvent } from "react";
import { api, type ConnectionKind, type Connections, type SearchResults, type User } from "../api.ts";
import { ConnectionForm, SERVICES } from "../connections.tsx";
import { Cover, StarButton } from "../components.tsx";
import { Mark, Search, Star } from "../icons.tsx";
import { refreshLibrary, setAlbumStar, setTrackStar, useLibrary } from "../library.ts";
import { firstName, setUser } from "../user.ts";
import { plural } from "../format.ts";

type Step = "hello" | "account" | "infinidysk" | "prowlarr" | "music";
const STEPS: Step[] = ["hello", "account", "infinidysk", "prowlarr", "music"];

function Dots({ step }: { step: Step }) {
  return (
    <div className="dots" aria-label={`Step ${STEPS.indexOf(step) + 1} of ${STEPS.length}`}>
      {STEPS.map((s) => <span key={s} className={s === step ? "on" : STEPS.indexOf(s) < STEPS.indexOf(step) ? "done" : ""} />)}
    </div>
  );
}

export function WelcomePage({ onDone, startAt = "hello" }: { onDone: () => void; startAt?: Step }) {
  const [step, setStep] = useState<Step>(startAt);
  // Signed in already, just not connected: only the connection steps are needed.
  const connectOnly = startAt === "infinidysk" || startAt === "prowlarr";
  const [user, setLocalUser] = useState<User | null>(null);

  return (
    <main className="signin welcome">
      <div className="signin-glow" aria-hidden />
      {step === "hello" && (
        <section className="signin-card hello">
          <Dots step={step} />
          <span className="signin-mark big"><Mark size={64} /></span>
          <h1>Welcome to Lodestar</h1>
          <p>Your own music, gathered one star at a time. Setting up takes a few minutes: an account, then connecting InfiniDysk and Prowlarr.</p>
          <button type="button" className="play-big wide" autoFocus onClick={() => setStep("account")}>Get started</button>
        </section>
      )}
      {step === "account" && (
        <CreateAccount onCreated={(u) => { setLocalUser(u); setUser(u); void refreshLibrary().catch(() => {}); setStep("infinidysk"); }} />
      )}
      {step === "infinidysk" && <ConnectStep kind="infinidysk" onNext={() => setStep("prowlarr")} />}
      {step === "prowlarr" && <ConnectStep kind="prowlarr" onNext={() => (connectOnly ? onDone() : setStep("music"))} />}
      {step === "music" && <FirstMusic name={firstName(user)} onDone={onDone} />}
    </main>
  );
}

const CONNECT_INTRO: Record<ConnectionKind, string> = {
  infinidysk: "Lodestar keeps your music in InfiniDysk and plays it from there. You'll need its address and two keys from its settings.",
  prowlarr: "When you star something, Lodestar asks Prowlarr to search your indexers for a copy.",
};

function ConnectStep({ kind, onNext }: { kind: ConnectionKind; onNext: () => void }) {
  const [data, setData] = useState<Connections | null>(null);
  const [done, setDone] = useState(false);
  // Set on the server before this step (from its .env file, say), not just now.
  const [already, setAlready] = useState(false);
  useEffect(() => { void api.connections().then((d) => { setData(d); setAlready(d.ready[kind]); }, () => {}); }, [kind]);
  return (
    <section className="signin-card wide-card connect-card" key={kind}>
      <Dots step={kind} />
      <h1>Connect {SERVICES[kind].name}</h1>
      <p>{CONNECT_INTRO[kind]}{already ? " Some details are already set on the server; check them and carry on." : ""}</p>
      <ConnectionForm key={kind} kind={kind} data={data} submitLabel={done ? "Connected" : already ? "Check and continue" : "Connect"}
        onSaved={(next) => { setData(next); setDone(true); setTimeout(onNext, 1100); }} />
    </section>
  );
}

function CreateAccount({ onCreated }: { onCreated: (user: User) => void }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = name.trim() && username.trim().length >= 3 && password.length >= 10;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      onCreated((await api.register(name, username, password)).user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="signin-card" onSubmit={submit}>
      <Dots step="account" />
      <h1>Create your account</h1>
      <p>This is how you'll sign in on the web and in the app.</p>
      <label className="field">
        <span>Your name</span>
        <input id="name" autoComplete="name" autoFocus value={name} maxLength={40} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        <span>Username</span>
        <input id="new-username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} maxLength={32}
          onChange={(event) => setUsername(event.target.value.replace(/\s/g, ""))} />
      </label>
      <label className="field">
        <span>Password</span>
        <span className="with-button">
          <input id="new-password" type={show ? "text" : "password"} autoComplete="new-password" value={password}
            aria-describedby="password-hint" onChange={(event) => setPassword(event.target.value)} />
          <button type="button" className="reveal" onClick={() => setShow(!show)} aria-pressed={show}>{show ? "Hide" : "Show"}</button>
        </span>
        <span id="password-hint" className={`hint-line ${password && password.length < 10 ? "warn" : ""}`}>
          {password.length >= 10 ? "Good length." : `At least 10 characters${password ? `, ${10 - password.length} to go` : ""}.`}
        </span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="play-big wide" disabled={busy || !ready}>{busy ? "Creating your account" : "Create account"}</button>
    </form>
  );
}

function FirstMusic({ name, onDone }: { name: string; onDone: () => void }) {
  const library = useLibrary();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [albums, setAlbums] = useState<Set<string>>(new Set());

  useEffect(() => {
    const query = q.trim();
    if (!query) { setResults(null); return; }
    let live = true;
    const timer = setTimeout(() => { api.search(query).then((r) => { if (live) setResults(r); }, () => {}); }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);

  const count = library.starred.size;
  const toggleAlbum = (id: string, title: string) => {
    const on = !albums.has(id);
    setAlbums((prev) => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next; });
    void setAlbumStar(id, [], on, on ? title : undefined).catch(() => {});
  };

  return (
    <section className="signin-card wide-card">
      <Dots step="music" />
      <h1>{name ? `Lovely to meet you, ${name}` : "Your first stars"}</h1>
      <p>Star a few songs or albums you love to start your collection. They'll be ready to play in moments.</p>
      <label className="search onboarding-search">
        <Search size={18} />
        <span className="sr">Search</span>
        <input type="search" autoFocus value={q} placeholder="An artist, album or song you love" autoComplete="off" onChange={(event) => setQ(event.target.value)} />
      </label>
      <div className="picks">
        {results?.tracks.slice(0, 5).map((t) => {
          const starred = library.starred.has(t.id);
          return (
            <div key={t.id} className="pick">
              <Cover src={t.album?.cover} size={120} />
              <span className="pick-text"><span className="pick-title">{t.title}</span><span className="pick-sub">Song · {t.artist}</span></span>
              <StarButton starred={starred} label={t.title} onToggle={() => void setTrackStar(t.id, !starred, starred ? undefined : t.title).catch(() => {})} />
            </div>
          );
        })}
        {results?.albums.slice(0, 4).map((a) => {
          const on = albums.has(a.id);
          return (
            <div key={a.id} className="pick">
              <Cover src={a.cover} size={120} />
              <span className="pick-text"><span className="pick-title">{a.title}</span><span className="pick-sub">Album · {a.artist}</span></span>
              <button type="button" className={`ghost small ${on ? "lit" : ""}`} aria-pressed={on} onClick={() => toggleAlbum(a.id, a.title)}>
                <Star size={14} filled={on} />{on ? "Starred" : "Star album"}
              </button>
            </div>
          );
        })}
        {results && !results.tracks.length && !results.albums.length && <p className="hint-line">Nothing found. Try another name.</p>}
      </div>
      <div className="welcome-foot">
        <span className="meta">{count ? `${plural(count, "song")} starred` : "You can always do this later."}</span>
        <button type="button" className={count ? "play-big" : "ghost"} onClick={onDone}>{count ? "Start listening" : "Skip for now"}</button>
      </div>
    </section>
  );
}

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import qrcode from "qrcode-generator";
import { api, type AppRelease, type DiscoverSectionId, type Preferences, type QualityChoice, type Scrobbling } from "../api.ts";
import { applyEq, applyLevel } from "../audiofx.ts";
import { BackupSettings } from "../backups.tsx";
import { ConnectionsSettings } from "../connections.tsx";
import { FlacSettings } from "../flaccheck.tsx";
import { Segmented, Switch } from "../components.tsx";
import { useTitle } from "../hooks.ts";
import { useGlide } from "../motion.ts";
import { Grip, Mark } from "../icons.tsx";
import { ACCENTS, BANDS, PRESETS, resolvedTheme, setPrefs, usePrefs, type PageLayout, type Prefs, type TextSize, type ThemeChoice } from "../prefs.ts";
import { useLocation } from "../router.tsx";
import { toast } from "../toast.ts";
import { usePhoneLayout } from "../ui.ts";
import { setUser, useUser } from "../user.ts";

const SECTIONS = [
  { id: "account", label: "Account" },
  { id: "appearance", label: "Appearance" },
  { id: "sound", label: "Sound" },
  { id: "discover", label: "Discover" },
  { id: "quality", label: "Quality" },
  { id: "flac-check", label: "FLAC check" },
  { id: "connections", label: "Connections" },
  { id: "scrobbling", label: "Scrobbling" },
  { id: "backups", label: "Backups" },
  { id: "app", label: "App" },
];

function Block({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="set-block" id={id} aria-labelledby={`${id}-title`}>
      <header>
        <h2 id={`${id}-title`}>{title}</h2>
        {intro && <p>{intro}</p>}
      </header>
      <div className="set-body">{children}</div>
    </section>
  );
}

function Row({ title, detail, children }: { title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text"><span className="set-row-title">{title}</span>{detail && <span className="set-row-detail">{detail}</span>}</div>
      {children && <div className="set-row-control">{children}</div>}
    </div>
  );
}

export function SettingsPage() {
  useTitle("Settings");
  const url = useLocation();
  // One section at a time; the address remembers which (#sound), so links can open one.
  const fromHash = () => SECTIONS.find((s) => s.id === location.hash.slice(1))?.id ?? "account";
  const [section, setSection] = useState(fromHash);
  const navGlide = useGlide<HTMLElement>(section);

  useEffect(() => {
    const result = url.searchParams.get("lastfm");
    if (result === "connected") { toast("Last.fm is connected"); setSection("scrobbling"); }
    if (result === "failed") { toast("Last.fm didn't connect. Try again."); setSection("scrobbling"); }
    const onHash = () => setSection(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On phones the sections scroll sideways: keep the open one in view.
  useEffect(() => {
    document.querySelector(".set-nav a.on")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [section]);

  const open = (id: string) => {
    history.replaceState(history.state, "", `${location.pathname}${location.search}#${id}`);
    setSection(id);
  };

  return (
    <div className="page settings">
      <h1 className="page-title">Settings</h1>
      <div className="set-layout">
        <nav className="set-nav glide" aria-label="Settings sections" ref={navGlide}>
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={section === s.id ? "on" : ""} aria-current={section === s.id ? "true" : undefined}
              onClick={(event) => { event.preventDefault(); open(s.id); }}>{s.label}</a>
          ))}
        </nav>
        <div className="set-main" key={section}>
          {section === "account" && <AccountSettings />}
          {section === "appearance" && <AppearanceSettings />}
          {section === "sound" && <SoundSettings />}
          {section === "discover" && <DiscoverSettings />}
          {section === "quality" && <QualitySettings />}
          {section === "flac-check" && (
            <Block id="flac-check" title="FLAC check" intro="Spots FLACs made from MP3 or AAC files. They're bigger, but sound no better than the file they came from.">
              <FlacSettings Row={Row} />
            </Block>
          )}
          {section === "connections" && (
            <Block id="connections" title="Connections" intro="The services Lodestar works with. Details saved here replace any in the server's .env file.">
              <ConnectionsSettings />
            </Block>
          )}
          {section === "scrobbling" && <ScrobblingSettings />}
          {section === "backups" && (
            <Block id="backups" title="Backups" intro="A copy of your stars, listening history and settings, made every night and checked. Your music isn't in it: that streams from Usenet.">
              <BackupSettings Row={Row} />
            </Block>
          )}
          {section === "app" && <AppSettings />}
        </div>
      </div>
    </div>
  );
}

function AccountSettings() {
  const user = useUser();
  const [name, setName] = useState(user?.name ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveName(event: FormEvent) {
    event.preventDefault();
    try {
      setUser((await api.updateMe(name)).user);
      toast("Name saved");
    } catch (e) { toast((e as Error).message); }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.changePassword(current, next);
      setCurrent(""); setNext("");
      toast(result.signedOut ? "Password changed. Other devices were signed out." : "Password changed");
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }

  return (
    <Block id="account" title="Account">
      <form className="set-row" onSubmit={saveName}>
        <div className="set-row-text"><label className="set-row-title" htmlFor="set-name">Your name</label><span className="set-row-detail">Signed in as @{user?.username}</span></div>
        <div className="set-row-control inline-form">
          <input id="set-name" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="ghost small" disabled={!name.trim() || name.trim() === user?.name}>Save</button>
        </div>
      </form>
      <form className="set-row stack" onSubmit={savePassword}>
        <div className="set-row-text"><span className="set-row-title">Password</span><span className="set-row-detail">Changing it signs out your other devices.</span></div>
        <div className="set-row-control pw-form">
          <input className="input" type="password" autoComplete="current-password" placeholder="Current password" aria-label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <input className="input" type="password" autoComplete="new-password" placeholder="New password, 10+ characters" aria-label="New password" value={next} onChange={(e) => setNext(e.target.value)} />
          <button type="submit" className="ghost small" disabled={busy || !current || next.length < 10}>Change password</button>
        </div>
      </form>
      <Row title="Other devices" detail="Sign out everywhere except this browser.">
        <button type="button" className="ghost small" onClick={() => void api.signOutOthers().then((r) => toast(r.signedOut ? `Signed out ${r.signedOut} other ${r.signedOut === 1 ? "device" : "devices"}` : "No other devices were signed in"), (e: Error) => toast(e.message))}>Sign out others</button>
      </Row>
    </Block>
  );
}

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: "night", label: "Night" },
  { value: "day", label: "Day" },
  { value: "system", label: "Match system" },
];

const TEXT_SIZES: Array<{ value: TextSize; label: string }> = [
  { value: "smaller", label: "Smaller" },
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
];

const LAYOUTS: Array<{ value: PageLayout; label: string }> = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];

function AppearanceSettings() {
  const prefs = usePrefs();
  const shade = resolvedTheme(prefs);
  return (
    <Block id="appearance" title="Appearance" intro="Saved on this device.">
      <div className="themes" role="radiogroup" aria-label="Theme">
        {THEMES.map((t) => (
          <button key={t.value} type="button" role="radio" aria-checked={prefs.theme === t.value}
            className={`theme-card ${prefs.theme === t.value ? "on" : ""}`} onClick={() => setPrefs({ theme: t.value })}>
            <span className={`theme-preview ${t.value}`} aria-hidden>
              <span className="tp-side" /><span className="tp-main"><span className="tp-line" /><span className="tp-line short" /><span className="tp-dot" /></span>
            </span>
            <span className="theme-name">{t.label}</span>
          </button>
        ))}
      </div>
      <Row title="Text size" detail="How big the words are.">
        <Segmented value={prefs.text} options={TEXT_SIZES} label="Text size" onChange={(text) => setPrefs({ text })} />
      </Row>
      <Row title="Layout" detail="Compact fits more on screen: slimmer song rows, smaller covers and one-line stars in the sidebar.">
        <Segmented value={prefs.layout} options={LAYOUTS} label="Layout" onChange={(layout) => setPrefs({ layout })} />
      </Row>
      <Row title="Colour" detail={ACCENTS.find((a) => a.key === prefs.accent)?.name}>
        <div className="swatches" role="radiogroup" aria-label="Colour">
          {ACCENTS.map((a) => (
            <button key={a.key} type="button" role="radio" aria-checked={prefs.accent === a.key} aria-label={a.name} title={a.name}
              className={`swatch ${prefs.accent === a.key ? "on" : ""}`} style={{ ["--sw" as string]: shade === "day" ? a.day : a.night }}
              onClick={() => setPrefs({ accent: a.key })} />
          ))}
        </div>
      </Row>
      <Row title="Colour wash" detail="Tints the background with your colour.">
        <Switch on={prefs.tint} label="Colour wash" onChange={(tint) => setPrefs({ tint })} />
      </Row>
      <Row title="Page animations" detail="Pages fade into each other and highlights glide. The visualiser has its own setting under Sound.">
        <Switch on={prefs.animations} label="Page animations" onChange={(animations) => setPrefs({ animations })} />
      </Row>
    </Block>
  );
}

// The sliders' travel in pixels; the curve and the knobs share it so they line up.
const TRACK = 168;
const TRACK_TOP = 24;

const bandLabel = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));

function EqCurve({ gains, on }: { gains: number[]; on: boolean }) {
  // A smooth line through the ten bands, drawn behind the sliders.
  const W = 1000, H = TRACK;
  const pts = gains.map((g, i) => [((i + 0.5) / gains.length) * W, H / 2 - (g / 12) * (H / 2)]);
  let d = `M0 ${pts[0][1]} L${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    d += ` C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`;
  }
  d += ` L${W} ${pts[pts.length - 1][1]}`;
  return (
    <svg className={`eq-curve ${on ? "" : "off"}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="eq-zero" />
      <path d={`${d} L${W} ${H} L0 ${H} Z`} className="eq-fill" />
      <path d={d} className="eq-line" />
    </svg>
  );
}

function SoundSettings() {
  const phone = usePhoneLayout();
  const prefs = usePrefs();
  const eq = prefs.eq;
  const setEq = (patch: Partial<Prefs["eq"]>) => {
    const nextEq = { ...eq, ...patch };
    setPrefs({ eq: nextEq });
    applyEq(nextEq);
  };

  return (
    <Block id="sound" title="Sound" intro="Saved on this device, so each pair of headphones or speakers can sound its best.">
      <Row title="Even volume" detail={prefs.level ? "Every song plays at the same loudness, so you don't have to keep changing the volume" : "Off. Songs play as loud as they were made"}>
        <Switch on={prefs.level} label="Even volume" onChange={(level) => { setPrefs({ level }); applyLevel(); }} />
      </Row>
      <Row title="Equaliser" detail={eq.on ? `${eq.preset} · applies to everything you play` : "Off"}>
        <Switch on={eq.on} label="Equaliser" onChange={(on) => setEq({ on })} />
      </Row>
      <div className={`eq ${eq.on ? "" : "is-off"}`}>
        <div className="chips" role="radiogroup" aria-label="Presets">
          {Object.keys(PRESETS).map((name) => (
            <button key={name} type="button" role="radio" aria-checked={eq.preset === name} className={`chip ${eq.preset === name ? "on" : ""}`}
              onClick={() => setEq({ preset: name, gains: [...PRESETS[name]], on: true })}>{name}</button>
          ))}
          {eq.preset === "Custom" && <span className="chip on static">Custom</span>}
        </div>
        <div className="eq-board">
          <EqCurve gains={eq.gains} on={eq.on} />
          <div className="eq-scale" aria-hidden><span>+12</span><span>0</span><span>−12</span></div>
          <div className="eq-bands">
            {BANDS.map((f, i) => (
              <label key={f} className="eq-band">
                <span className="eq-value">{eq.gains[i] > 0 ? "+" : ""}{eq.gains[i]}</span>
                <input type="range" min={-12} max={12} step={1} value={eq.gains[i]} aria-label={`${bandLabel(f)} hertz`}
                  aria-valuetext={`${eq.gains[i]} decibels`}
                  onChange={(e) => { const gains = [...eq.gains]; gains[i] = Number(e.target.value); setEq({ gains, preset: "Custom", on: true }); }} />
                <span className="eq-thumb" aria-hidden style={{ top: TRACK_TOP + ((12 - eq.gains[i]) / 24) * TRACK }} />
                <span className="eq-freq">{bandLabel(f)}</span>
              </label>
            ))}
          </div>
        </div>
        <p className="set-note">When you boost, Lodestar lowers the overall level to match, so loud songs don't distort.</p>
      </div>
      {!phone && (
        <Row title="Visualiser" detail={VISUALISER_DETAIL[prefs.visualiser]}>
          <Segmented label="Visualiser" value={prefs.visualiser} onChange={(visualiser) => setPrefs({ visualiser })}
            options={[{ value: "aurora", label: "Aurora" }, { value: "spectrum", label: "Spectrum" }, { value: "halo", label: "Halo" }, { value: "off", label: "Off" }]} />
        </Row>
      )}
    </Block>
  );
}

// What each visualiser looks like (the phone app has the same four).
const VISUALISER_DETAIL = {
  aurora: "Soft waves of colour rise from the bottom of the full-screen player.",
  spectrum: "A row of bars, bass on the left and treble on the right.",
  halo: "A gentle glow behind the artwork that swells with the beat.",
  off: "No visualiser. The full-screen player stays still.",
} as const;

// What "If there's no copy of that kind" means for the quality picked (same words as the apps).
function fallbackDetail(quality: string | null, fallback: string | undefined): string {
  if (fallback !== "wait") return "Lodestar takes the best copy it can find instead, even an MP3.";
  if (quality === "hires") return "Hi-Res FLAC first, then CD quality FLAC. If there's neither, Lodestar takes nothing and looks again every 12 hours.";
  if (quality === "compact") return "Only an MP3 will do. If there isn't one, Lodestar takes nothing and looks again every 12 hours.";
  return "Only FLAC will do. If there isn't one, Lodestar takes nothing and looks again every 12 hours.";
}

const QUALITIES: Array<{ value: QualityChoice; title: string; badge?: string; detail: string; size: string }> = [
  { value: "lossless", title: "Lossless", badge: "Recommended", detail: "CD quality FLAC. Exactly what's on the disc.", size: "About 300 MB an album" },
  { value: "hires", title: "Hi-Res", detail: "24-bit FLAC where it exists, CD quality where it doesn't. Most ears won't hear the difference.", size: "Up to 1–2 GB an album" },
  { value: "compact", title: "High quality", detail: "320 kbps MP3. Starts faster and is far kinder to mobile data.", size: "About 100 MB an album" },
];

function QualitySettings() {
  const [prefs, setPrefsState] = useState<Preferences | null>(null);
  useEffect(() => { void api.preferences().then(setPrefsState, () => {}); }, []);

  async function save(patch: Partial<Preferences>) {
    const before = prefs;
    if (prefs) setPrefsState({ ...prefs, ...patch });
    try { setPrefsState(await api.setPreferences(patch)); toast("Saved"); }
    catch { setPrefsState(before); toast("Couldn't save that. Try again in a moment."); }
  }

  const quality = prefs?.quality ?? null;
  return (
    <Block id="quality" title="Quality" intro="Which kind of copy Lodestar looks for first when you star something.">
      <div className="qualities" role="radiogroup" aria-label="Preferred quality">
        {QUALITIES.map((q) => (
          <button key={q.value} type="button" role="radio" aria-checked={quality === q.value} disabled={!prefs}
            className={`quality ${quality === q.value ? "on" : ""}`} onClick={() => void save({ quality: q.value })}>
            <span className="quality-radio" aria-hidden />
            <span className="quality-text">
              <span className="quality-title">{q.title}{q.badge && <span className="quality-badge">{q.badge}</span>}</span>
              <span className="quality-detail">{q.detail}</span>
            </span>
            <span className="quality-size">{q.size}</span>
          </button>
        ))}
      </div>
      <Row title="If there's no copy of that kind" detail={fallbackDetail(quality, prefs?.fallback)}>
        <Segmented label="If there's no copy of that kind" value={prefs?.fallback ?? "next-best"} onChange={(fallback) => void save({ fallback })}
          options={[{ value: "next-best", label: "Next best" }, { value: "wait", label: "Keep waiting" }]} />
      </Row>
      <p className="set-note">Applies to music you star from now on. To change the copy of something you already have, open the album and choose Copies.</p>
    </Block>
  );
}

const DISCOVER_PARTS: Record<DiscoverSectionId, { title: string; detail: string }> = {
  new: { title: "New from your artists", detail: "Recent albums and singles from artists you star and play." },
  picks: { title: "Songs picked for you", detail: "A fresh mix each day from your favourite artists' circles." },
  favourites: { title: "Loved elsewhere", detail: "Your most played songs from imported history that aren't in your stars yet." },
  moment: { title: "Your time of the week", detail: "What you play most on weekday mornings, weekend nights and so on, for right now." },
  forgotten: { title: "Forgotten favourites", detail: "Songs you played loads, but not for over a year." },
  similar: { title: "Artists like yours", detail: "Similar artists you haven't starred yet." },
  charts: { title: "What's big right now", detail: "The albums chart, for a look outside your usual taste." },
};

type Layout = Preferences["discover"];
const moved = (list: Layout, from: number, to: number) => {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
};

// Switch sections on or off, and drag them (or use the up and down keys on the handle) into
// the order Discover shows them. Saved for your account, so every device agrees.
function DiscoverSettings() {
  const [list, setList] = useState<Layout | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const latest = useRef<Layout | null>(null);
  const before = useRef<Layout | null>(null);
  const rows = useRef<HTMLOListElement>(null);
  latest.current = list;

  useEffect(() => { void api.preferences().then((p) => setList(p.discover), () => {}); }, []);

  async function save(next: Layout, previous: Layout) {
    setList(next);
    try { setList((await api.setPreferences({ discover: next })).discover); toast("Saved"); }
    catch { setList(previous); toast("Couldn't save that. Try again in a moment."); }
  }

  // While dragging, the row swaps with a neighbour once the pointer passes its middle.
  function follow(id: string, y: number) {
    const now = latest.current;
    const box = rows.current;
    if (!now || !box) return;
    const i = now.findIndex((x) => x.id === id);
    const middle = (el?: Element) => { const r = el!.getBoundingClientRect(); return r.top + r.height / 2; };
    if (i > 0 && y < middle(box.children[i - 1])) setList(moved(now, i, i - 1));
    else if (i < now.length - 1 && y > middle(box.children[i + 1])) setList(moved(now, i, i + 1));
  }

  return (
    <Block id="discover" title="Discover" intro="Choose what Discover shows and in what order. Drag a section by its handle to move it.">
      <ol className="disc-set" ref={rows}>
        {(list ?? []).map((item, i) => {
          const part = DISCOVER_PARTS[item.id];
          return (
            <li key={item.id} className={`disc-set-row ${dragging === item.id ? "dragging" : ""} ${item.on ? "" : "off"}`}>
              <button type="button" className="grip" aria-label={`Move ${part.title}, now number ${i + 1}. Use the up and down keys.`}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); before.current = list; setDragging(item.id); }}
                onPointerMove={(e) => { if (dragging === item.id) follow(item.id, e.clientY); }}
                onPointerUp={() => {
                  setDragging(null);
                  const start = before.current; before.current = null;
                  if (start && latest.current && start.map((x) => x.id).join() !== latest.current.map((x) => x.id).join()) void save(latest.current, start);
                }}
                onKeyDown={(e) => {
                  if (!list || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  const next = moved(list, i, i + (e.key === "ArrowUp" ? -1 : 1));
                  if (next !== list) void save(next, list);
                }}>
                <Grip />
              </button>
              <div className="set-row-text">
                <span className="set-row-title">{part.title}</span>
                <span className="set-row-detail">{part.detail}</span>
              </div>
              <Switch on={item.on} label={`Show ${part.title}`} onChange={(on) => list && void save(list.map((x) => (x.id === item.id ? { ...x, on } : x)), list)} />
            </li>
          );
        })}
      </ol>
    </Block>
  );
}

function ScrobblingSettings() {
  const [state, setState] = useState<Scrobbling | null>(null);
  const [lbToken, setLbToken] = useState("");
  const [fmKey, setFmKey] = useState("");
  const [fmSecret, setFmSecret] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { void api.scrobbling().then(setState, () => {}); }, []);

  async function run<T>(what: string, work: () => Promise<T>) {
    setBusy(what);
    try { return await work(); } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <Block id="scrobbling" title="Scrobbling" intro="Send what you listen to on to Last.fm or ListenBrainz. A song counts once it's played halfway, or for four minutes.">
      <div className="service">
        <div className="service-head">
          <span className="service-name">ListenBrainz</span>
          {state?.listenbrainz.connected && <span className="pill ok">Connected as {state.listenbrainz.user}</span>}
        </div>
        {state?.listenbrainz.connected ? (
          <button type="button" className="ghost small" disabled={busy === "lb"} onClick={() => void run("lb", async () => setState(await api.disconnect("listenbrainz")))}>Disconnect</button>
        ) : (
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void run("lb", async () => { setState(await api.connectListenBrainz(lbToken)); setLbToken(""); toast("ListenBrainz is connected"); }); }}>
            <input className="input" placeholder="Your user token" aria-label="ListenBrainz user token" value={lbToken} onChange={(e) => setLbToken(e.target.value)} autoComplete="off" spellCheck={false} />
            <button type="submit" className="ghost small" disabled={!lbToken.trim() || busy === "lb"}>{busy === "lb" ? "Checking" : "Connect"}</button>
          </form>
        )}
        {!state?.listenbrainz.connected && <p className="set-note">Find your token at <a href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">listenbrainz.org/settings</a>.</p>}
      </div>
      <div className="service">
        <div className="service-head">
          <span className="service-name">Last.fm</span>
          {state?.lastfm.connected && <span className="pill ok">Connected as {state.lastfm.user}</span>}
        </div>
        {state?.lastfm.connected ? (
          <button type="button" className="ghost small" disabled={busy === "fm"} onClick={() => void run("fm", async () => setState(await api.disconnect("lastfm")))}>Disconnect</button>
        ) : (
          <>
            <form className="fm-form" onSubmit={(e) => { e.preventDefault(); void run("fm", async () => { location.assign((await api.startLastfm(fmKey, fmSecret)).url); }); }}>
              <input className="input" placeholder="API key" aria-label="Last.fm API key" value={fmKey} onChange={(e) => setFmKey(e.target.value)} autoComplete="off" spellCheck={false} />
              <input className="input" placeholder="Shared secret" aria-label="Last.fm shared secret" value={fmSecret} onChange={(e) => setFmSecret(e.target.value)} autoComplete="off" spellCheck={false} />
              <button type="submit" className="ghost small" disabled={!fmKey.trim() || !fmSecret.trim() || busy === "fm"}>Connect to Last.fm</button>
            </form>
            <p className="set-note">Last.fm needs a free API key of your own: create one at <a href="https://www.last.fm/api/account/create" target="_blank" rel="noreferrer">last.fm/api/account/create</a> (any name works), paste the key and secret here, then allow Lodestar on Last.fm's page.</p>
          </>
        )}
      </div>
      {state && state.waiting > 0 && <p className="set-note">{state.waiting} {state.waiting === 1 ? "listen is" : "listens are"} waiting to send; Lodestar keeps retrying.</p>}
    </Block>
  );
}

// On an Android phone the download is right here; anywhere else, a QR code carries it over.
const onAndroid = /Android/i.test(navigator.userAgent);

function AppSettings() {
  const [phone, setPhone] = useState<AppRelease | null | undefined>(undefined);
  const [showCode, setShowCode] = useState(false);
  useEffect(() => { void api.appLatest().then(setPhone, () => setPhone(null)); }, []);
  return (
    <Block id="app" title="App">
      <Row title="Android app" detail={phone === undefined ? "Checking for the app." : !phone ? "The phone app isn't available yet."
        : onAndroid ? `Version ${phone.versionName}, ${Math.round(phone.size / 1e6)} MB. Android asks once to allow installs from your browser. After that, the app updates itself.`
        : `Version ${phone.versionName}, ${Math.round(phone.size / 1e6)} MB. Scan a code with your phone's camera to download it. After that, the app updates itself.`}>
        {phone && (onAndroid
          ? <a className="play-big small" href={api.apkUrl} download>Download</a>
          : <button type="button" className="play-big small" onClick={() => setShowCode(true)}>Show code</button>)}
      </Row>
      <div className="about"><Mark size={18} /><span>Lodestar 0.3</span></div>
      {showCode && phone && <PhoneCode release={phone} onClose={() => setShowCode(false)} />}
    </Block>
  );
}

// The QR code: a 30-minute link that downloads the app without signing in on the phone.
function PhoneCode({ release, onClose }: { release: AppRelease; onClose: () => void }) {
  const [link, setLink] = useState<{ url: string; expires: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  async function make() {
    setFailed(null);
    try {
      const made = await api.appLink();
      setLink({ url: location.origin + made.path, expires: Date.now() + made.lastsMs });
    } catch (e) { setFailed((e as Error).message); }
  }

  useEffect(() => {
    void make();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    window.addEventListener("keydown", onKey);
    document.body.classList.add("locked");
    return () => { window.removeEventListener("keydown", onKey); window.clearInterval(timer); document.body.classList.remove("locked"); };
  }, [onClose]);

  const cells = useMemo(() => {
    if (!link) return null;
    const qr = qrcode(0, "M");
    qr.addData(link.url);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return { n, d };
  }, [link]);

  const left = link ? Math.max(0, link.expires - now) : 0;
  const expired = link !== null && left === 0;
  const minutes = Math.max(1, Math.round(left / 60_000));

  return createPortal(
    <div className="activity-layer code-layer" onClick={onClose}>
      <div className="code-card" role="dialog" aria-label="Get Lodestar on your phone" onClick={(event) => event.stopPropagation()}>
        <h2>Get Lodestar on your phone</h2>
        <p className="code-lede">Point your phone's camera at the code and open the link.</p>
        <div className={`code-tile${expired ? " spent" : ""}`}>
          {cells
            ? <svg viewBox={`-3 -3 ${cells.n + 6} ${cells.n + 6}`} shapeRendering="crispEdges" role="img" aria-label="QR code for the download link"><path d={cells.d} /></svg>
            : <span className="code-wait">{failed ?? "Making a code"}</span>}
          {expired && <button type="button" className="play-big small code-again" onClick={() => void make()}>New code</button>}
        </div>
        <ol className="code-steps">
          <li>Open the download when it finishes ({Math.round(release.size / 1e6)} MB).</li>
          <li>Android asks once to allow installs from your browser. Allow it, then tap Install.</li>
          <li>Open Lodestar and sign in with your usual username and password.</li>
        </ol>
        <div className="code-foot">
          <span>{failed ? failed : expired ? "This code has run out." : link ? `Works for ${minutes} more minute${minutes === 1 ? "" : "s"}. Version ${release.versionName}.` : ""}</span>
          <button type="button" className="ghost small" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

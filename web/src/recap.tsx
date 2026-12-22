// Your year in review: a full-screen run of cards for any year your history covers, made
// from that year's Stats. Click or press → for the next card, ← to go back, Esc to close.
// Cards move on by themselves every few seconds unless you've paused (Space).
import { useEffect, useState, type ReactNode } from "react";
import type { Milestone, Stats } from "./api.ts";
import { Cover } from "./components.tsx";
import * as I from "./icons.tsx";

const n = (v: number) => v.toLocaleString("en-GB");
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const CARD_MS = 6500;
const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const shortDay = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const nth = (v: number) => `${n(v)}${v % 100 >= 11 && v % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][v % 10] ?? "th"}`;

// Who you are by the hour you listen most.
function listener(hour: number) {
  if (hour >= 5 && hour < 9) return { name: "an early bird", why: "Your music starts before most people's coffee." };
  if (hour >= 9 && hour < 17) return { name: "a daytime listener", why: "Music is what gets you through the day." };
  if (hour >= 17 && hour < 22) return { name: "an evening listener", why: "You save the best for after work." };
  return { name: "a night owl", why: "The later it gets, the more you play." };
}

export function milestoneText(m: Milestone): { head: string; body: string } {
  const when = shortDay(m.at);
  if (m.kind === "first") return { head: `Met ${m.artist}`, body: `Your first listen was “${m.title}”, on ${when}.` };
  if (m.kind === "artist") return { head: `${n(m.n)} ${m.artist} listens`, body: `Reached with “${m.title}” on ${when}.` };
  return { head: `Your ${nth(m.n)} listen`, body: `“${m.title}” by ${m.artist}, on ${when}.` };
}

export function Recap({ data, year, onClose }: { data: Stats; year: string; onClose: () => void }) {
  const t = data.totals;
  const f = data.facts;
  const hours = Math.round(t.minutes / 60);
  const top = data.artists[0];
  const song = data.songs[0];
  const who = f.topHour != null ? listener(f.topHour) : null;
  let peak = { d: 0, v: -1 };
  data.week.forEach((row, d) => { const v = row.reduce((a, b) => a + b, 0); if (v > peak.v) peak = { d, v }; });

  const cards: Array<{ key: string; body: ReactNode }> = [
    { key: "intro", body: <>
      <span className="rc-kicker">Your year in music</span>
      <p className="rc-huge">{year}</p>
      <p className="rc-line">{n(t.listens)} listens, {n(t.artists)} artists, {n(t.songs)} songs. Here's how it went.</p>
    </> },
    { key: "time", body: <>
      <span className="rc-kicker">You listened for</span>
      <p className="rc-huge">{t.estimated ? "~" : ""}{n(hours)}</p>
      <p className="rc-line">hours{t.minutes >= 2880 ? `, or ${n(Math.round(t.minutes / 1440))} whole days` : ""}. That's about {n(Math.round(t.minutes / Math.max(1, f.daysListened ?? 1)))} minutes on every day you pressed play.</p>
    </> },
  ];
  if (top) cards.push({ key: "artist", body: <>
    <span className="rc-kicker">Your artist of the year</span>
    <Cover src={top.picture} size={500} round alt="" className="rc-photo" />
    <p className="rc-big">{top.name}</p>
    <p className="rc-line">{n(top.listens)} listens, {n(Math.round(top.minutes / 60))} hours together.</p>
  </> });
  if (song) cards.push({ key: "song", body: <>
    <span className="rc-kicker">Your song of the year</span>
    <Cover src={song.cover} size={500} alt="" className="rc-cover" />
    <p className="rc-big">{song.title}</p>
    <p className="rc-line">by {song.artist}, played {n(song.listens)} times.</p>
  </> });
  if (data.artists.length >= 3) cards.push({ key: "artists", body: <>
    <span className="rc-kicker">Top artists</span>
    <ol className="rc-list">{data.artists.slice(0, 5).map((a, i) => (
      <li key={a.name}><span className="rc-n">{i + 1}</span><Cover src={a.picture} size={120} round alt="" /><strong>{a.name}</strong><span>{n(a.listens)}</span></li>
    ))}</ol>
  </> });
  if (data.songs.length >= 3) cards.push({ key: "songs", body: <>
    <span className="rc-kicker">Top songs</span>
    <ol className="rc-list">{data.songs.slice(0, 5).map((s, i) => (
      <li key={`${s.artist}|${s.title}`}><span className="rc-n">{i + 1}</span><Cover src={s.cover} size={120} alt="" /><strong>{s.title}<em>{s.artist}</em></strong><span>{n(s.listens)}</span></li>
    ))}</ol>
  </> });
  if (who) cards.push({ key: "when", body: <>
    <span className="rc-kicker">When you listen</span>
    <p className="rc-big">You're {who.name}</p>
    <p className="rc-line">{who.why} {DAYS[peak.d]}s were your biggest day of the week.</p>
  </> });
  if (f.busiestDay || (f.streak && f.streak.days > 1)) cards.push({ key: "days", body: <>
    <span className="rc-kicker">Big days</span>
    {f.busiestDay && <><p className="rc-big">{n(f.busiestDay.listens)} songs</p><p className="rc-line">on {longDay(f.busiestDay.day)}, your busiest day.</p></>}
    {f.streak && f.streak.days > 1 && <p className="rc-line rc-gap">And a streak of <strong>{n(f.streak.days)} days</strong> in a row with music.</p>}
  </> });
  const marks = f.milestones ?? [];
  if ((f.newArtists ?? 0) > 0 || marks.length) cards.push({ key: "new", body: <>
    <span className="rc-kicker">Along the way</span>
    {(f.newArtists ?? 0) > 0 && <p className="rc-big">{n(f.newArtists!)} new artists</p>}
    <ul className="rc-marks">{marks.slice(0, 4).map((m) => { const x = milestoneText(m); return <li key={`${m.kind}${m.n}${m.artist}`}><strong>{x.head}</strong><span>{x.body}</span></li>; })}</ul>
  </> });
  cards.push({ key: "outro", body: <>
    <span className="rc-kicker">That was</span>
    <p className="rc-huge">{year}</p>
    <p className="rc-line">Thanks for listening.</p>
    <button type="button" className="ghost" onClick={onClose}>Back to Stats</button>
  </> });

  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const last = cards.length - 1;
  const go = (i: number) => setAt(Math.max(0, Math.min(last, i)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setAt((i) => Math.min(last, i + 1));
      else if (e.key === "ArrowLeft") setAt((i) => Math.max(0, i - 1));
      else if (e.key === " ") { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last, onClose]);
  useEffect(() => {
    if (paused || at === last) return;
    const timer = window.setTimeout(() => setAt((i) => Math.min(last, i + 1)), CARD_MS);
    return () => window.clearTimeout(timer);
  }, [at, paused, last]);

  return (
    <div className="recap" role="dialog" aria-modal aria-label={`Your ${year} in review`}>
      <div className="rc-bars" aria-hidden>
        {cards.map((c, i) => (
          <span key={c.key}><i className={i < at ? "done" : i === at ? (paused ? "now paused" : "now") : ""} style={{ animationDuration: `${CARD_MS}ms` }} /></span>
        ))}
      </div>
      <button type="button" className="rc-close" aria-label="Close" onClick={onClose}><I.Close size={20} /></button>
      <button type="button" className="rc-pause" onClick={() => setPaused(!paused)}>{paused ? <I.Play size={16} /> : <I.Pause size={16} />}{paused ? "Play" : "Pause"}</button>
      <div className="rc-tap rc-tap-back" onClick={() => go(at - 1)} aria-hidden />
      <div className="rc-tap rc-tap-next" onClick={() => go(at + 1)} aria-hidden />
      <section className="rc-card" key={cards[at]!.key} aria-live="polite">{cards[at]!.body}</section>
    </div>
  );
}

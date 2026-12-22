// Stats, just for fun: how much you've listened, to what, and when. Covers Lodestar's own
// plays plus any history imported from Spotify, Last.fm or ListenBrainz.
import { useGlide } from "../motion.ts";
import { useEffect, useMemo, useState } from "react";
import { api, type Stats } from "../api.ts";
import { Cover } from "../components.tsx";
import { useTitle } from "../hooks.ts";
import * as I from "../icons.tsx";
import { Link, albumPath, artistPath } from "../router.tsx";
import { ArtistLink } from "../names.tsx";
import { Recap, milestoneText } from "../recap.tsx";

const n = (v: number) => v.toLocaleString("en-GB");
const listens = (v: number) => `${n(v)} ${v === 1 ? "listen" : "listens"}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SOURCE_NAME: Record<string, string> = { lodestar: "Lodestar", spotify: "Spotify", lastfm: "Last.fm", listenbrainz: "ListenBrainz" };

function timeSpent(minutes: number): { value: string; unit: string } {
  if (minutes < 120) return { value: n(minutes), unit: minutes === 1 ? "minute" : "minutes" };
  const hours = Math.round(minutes / 60);
  return { value: n(hours), unit: hours === 1 ? "hour" : "hours" };
}
const hourText = (h: number) => (h === 0 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h}am` : `${h - 12}pm`);
const dayText = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const bucketText = (key: string) => key.length === 7 ? `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}` : dayText(key);

function periodName(id: string) {
  return id === "30d" ? "in the last 30 days" : id === "all" ? "all time" : `in ${id}`;
}

function Timeline({ data }: { data: Stats["timeline"] }) {
  const peak = useMemo(() => data.reduce((best, b, i) => (b.minutes > data[best]!.minutes ? i : best), 0), [data]);
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((b) => b.minutes));
  const shown = data[hover ?? peak];
  const daily = data[0]?.key.length === 10;
  const label = (key: string, i: number) => {
    if (daily) return i % 5 === 0 ? String(Number(key.slice(8))) : "";
    const month = Number(key.slice(5));
    if (data.length <= 12) return MONTHS[month - 1]!.slice(0, 3);
    return month === 1 || i === 0 ? key.slice(0, 4) : "";
  };
  return (
    <section className="st-block st-timeline" aria-label="Listening over time">
      <div className="st-readout" aria-live="polite">
        {shown && <>
          <span>{hover === null ? (daily ? "Busiest day" : "Busiest month") : bucketText(shown.key)}</span>
          <strong>{timeSpent(shown.minutes).value} {timeSpent(shown.minutes).unit}</strong>
          <span>{n(shown.listens)} listen{shown.listens === 1 ? "" : "s"}{hover === null ? ` · ${bucketText(shown.key)}` : ""}</span>
        </>}
      </div>
      <div className={`st-bars ${data.length > 40 ? "dense" : ""}`} onMouseLeave={() => setHover(null)}>
        {data.map((b, i) => (
          <button key={b.key} type="button" className={`st-bar ${i === (hover ?? peak) ? "on" : ""}`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)}
            aria-label={`${bucketText(b.key)}: ${timeSpent(b.minutes).value} ${timeSpent(b.minutes).unit}`}>
            <span style={{ height: `${Math.max(b.minutes ? 3 : 0, (b.minutes / max) * 100)}%` }} />
          </button>
        ))}
      </div>
      <div className={`st-axis ${data.length > 40 ? "dense" : ""}`} aria-hidden>
        {data.map((b, i) => <span key={b.key}>{label(b.key, i)}</span>)}
      </div>
    </section>
  );
}

function Week({ week }: { week: number[][] }) {
  const max = Math.max(1, ...week.flat());
  let best = { d: 0, h: 0, v: -1 };
  week.forEach((row, d) => row.forEach((v, h) => { if (v > best.v) best = { d, h, v }; }));
  return (
    <section className="st-block">
      <h2>When you listen</h2>
      <p className="st-sub">Most often around {hourText(best.h)} on {DAYS[best.d]}s.</p>
      <div className="st-week" role="img" aria-label={`Listening by day and hour. Busiest: ${DAYS[best.d]} around ${hourText(best.h)}.`}>
        {week.map((row, d) => (
          <div key={d} className="st-week-row">
            <span className="st-week-day">{DAYS[d]!.slice(0, 3)}</span>
            {row.map((v, h) => <span key={h} className="st-cell" style={{ ["--a" as string]: v ? 0.12 + 0.88 * (v / max) : 0 }} title={`${DAYS[d]} ${hourText(h)}: ${n(v)}`} />)}
          </div>
        ))}
        <div className="st-week-row st-week-hours" aria-hidden>
          <span className="st-week-day" />
          {Array.from({ length: 24 }, (_, h) => <span key={h}>{h % 6 === 0 ? hourText(h) : ""}</span>)}
        </div>
      </div>
    </section>
  );
}

function Rank({ i }: { i: number }) { return <span className="st-rank">{i + 1}</span>; }

export function StatsPage() {
  useTitle("Stats");
  const [period, setPeriod] = useState<string | null>(null);
  const [data, setData] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [recap, setRecap] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api.stats(period ?? "year").then((d) => {
      if (!live) return;
      // Nothing this year yet but older history: show all time instead of an empty page.
      if (period === null && !d.totals.listens && d.years.length) { setPeriod("all"); return; }
      setData(d); setFailed(false); setLoading(false);
    }, () => { if (live) { setFailed(true); setLoading(false); } });
    return () => { live = false; };
  }, [period]);

  const current = period ?? "year";
  const thisYear = new Date().getFullYear();
  const choices = [
    { id: "30d", label: "Last 30 days" },
    ...(data?.years ?? [thisYear]).map((y) => ({ id: y === thisYear ? "year" : String(y), label: String(y) })),
    { id: "all", label: "All time" },
  ];

  const periodGlide = useGlide<HTMLDivElement>(current);

  const header = (
    <header className="st-head">
      <h1 className="page-title">Stats</h1>
      <div className="chips st-periods glide" role="tablist" aria-label="Period" ref={periodGlide}>
        {choices.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={current === c.id} className={`chip ${current === c.id ? "on" : ""}`} onClick={() => setPeriod(c.id)}>{c.label}</button>
        ))}
      </div>
    </header>
  );

  if (failed && !data) return <div className="page stats">{header}<p className="activity-quiet">Couldn't load your stats. Try again in a moment.</p></div>;
  if (!data) return <div className="page stats">{header}<div className="st-loading"><span className="pulse" aria-hidden />Adding it all up</div></div>;

  if (!data.totals.listens) {
    return (
      <div className="page stats">
        {header}
        <section className="st-empty">
          <span className="st-empty-mark" aria-hidden><I.Chart size={34} /></span>
          <h2>{data.years.length ? `Nothing ${periodName(data.period)}` : "No listens yet"}</h2>
          <p>{data.years.length ? "Pick another period above." : "Play something and it shows up here. Or bring in years of history from Spotify, Last.fm or ListenBrainz."}</p>
          <Link to="/import/history" className="play-big small"><I.Clock size={16} />Import listening history</Link>
        </section>
      </div>
    );
  }

  const t = data.totals;
  const spent = timeSpent(t.minutes);
  const top = data.artists[0];
  const f = data.facts;
  const sources = Object.entries(data.sources).sort((a, b) => b[1] - a[1]);

  return (
    <div className={`page stats ${loading ? "is-loading" : ""}`}>
      {header}

      <section className="st-hero">
        <div className="st-hero-text">
          <span className="st-kicker">You listened to</span>
          <p className="st-big"><strong>{t.estimated ? "about " : ""}{spent.value}</strong> {spent.unit}</p>
          <span className="st-kicker">of music {periodName(data.period)}{t.minutes >= 2880 ? `, or ${n(Math.round(t.minutes / 1440))} whole days` : ""}.</span>
          <dl className="st-figures">
            <div><dt>Listens</dt><dd>{n(t.listens)}</dd></div>
            <div><dt>Artists</dt><dd>{n(t.artists)}</dd></div>
            <div><dt>Songs</dt><dd>{n(t.songs)}</dd></div>
            <div><dt>Days with music</dt><dd>{n(f.daysListened ?? 0)}</dd></div>
          </dl>
          {/^\d{4}$/.test(data.period) && t.listens >= 50 && (
            <button type="button" className="play-big small st-recap" onClick={() => setRecap(true)}><I.Play size={14} />Your {data.period} in review</button>
          )}
        </div>
        {top && (
          <Link to={top.id ? artistPath(top.id) : `/search?q=${encodeURIComponent(top.name)}`} className="st-top-artist">
            <Cover src={top.picture} size={500} round alt="" />
            <span className="st-top-label">Most played artist</span>
            <strong>{top.name}</strong>
            <span>{listens(top.listens)} · {timeSpent(top.minutes).value} {timeSpent(top.minutes).unit}</span>
          </Link>
        )}
      </section>

      {data.timeline.filter((b) => b.listens > 0).length >= 3 && <Timeline data={data.timeline} />}

      <div className="st-two">
        <section className="st-block">
          <h2>Top artists</h2>
          <ol className="st-list">
            {data.artists.map((a, i) => (
              <li key={a.name}>
                <Link to={a.id ? artistPath(a.id) : `/search?q=${encodeURIComponent(a.name)}`} className="st-item">
                  <Rank i={i} /><Cover src={a.picture} size={120} round />
                  <span className="st-item-text"><strong>{a.name}</strong><span>{listens(a.listens)}</span></span>
                  <span className="st-meter" aria-hidden><span style={{ width: `${(a.listens / data.artists[0]!.listens) * 100}%` }} /></span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
        <section className="st-block">
          <h2>Top songs</h2>
          <ol className="st-list">
            {data.songs.map((s, i) => (
              <li key={`${s.artist}|${s.title}`}>
                <div className="st-item stretch-box">
                  <Rank i={i} /><Cover src={s.cover} size={120} />
                  <span className="st-item-text">
                    <Link to={s.albumId ? albumPath(s.albumId) : `/search?q=${encodeURIComponent(`${s.artist} ${s.title}`)}`} className="stretch"><strong>{s.title}</strong></Link>
                    <span><ArtistLink name={s.artist} /></span>
                  </span>
                  <span className="st-count">{n(s.listens)}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {data.albums.length > 0 && (
        <section className="st-block">
          <h2>Top albums</h2>
          <ol className="st-albums">
            {data.albums.map((a, i) => (
              <li key={`${a.artist}|${a.title}`}>
                <div className="st-album stretch-box">
                  <span className="st-album-art"><Cover src={a.cover} size={250} /><Rank i={i} /></span>
                  <Link to={a.id ? albumPath(a.id) : `/search?q=${encodeURIComponent(`${a.artist} ${a.title}`)}`} className="stretch"><strong>{a.title}</strong></Link>
                  <span><ArtistLink name={a.artist} /> · {n(a.listens)}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="st-two">
        <Week week={data.week} />
        <section className="st-block">
          <h2>Notes</h2>
          <ul className="st-facts">
            {f.streak && f.streak.days > 1 && (
              <li><strong>{n(f.streak.days)} days</strong><span>Your longest run of listening every day, from {shortDay(f.streak.from)} to {shortDay(f.streak.to)}.</span></li>
            )}
            {f.busiestDay && (
              <li><strong>{listens(f.busiestDay.listens)}</strong><span>On {dayText(f.busiestDay.day)}, your busiest day.</span></li>
            )}
            {f.onRepeat && (
              <li><strong>{f.onRepeat.times} times in a day</strong><span>“{f.onRepeat.title}” by <ArtistLink name={f.onRepeat.artist} />, on {shortDay(f.onRepeat.day)}. On repeat.</span></li>
            )}
            {f.newArtists != null && f.newArtists > 0 && (
              <li><strong>{n(f.newArtists)} new artists</strong><span>Artists you heard for the first time {periodName(data.period)}.</span></li>
            )}
            {f.mostSkipped && (
              <li><strong>Skipped {f.mostSkipped.times} times</strong><span>“{f.mostSkipped.title}” by <ArtistLink name={f.mostSkipped.artist} />. Maybe it's time.</span></li>
            )}
            {f.first && (
              <li><strong>First listen</strong><span>“{f.first.title}” by <ArtistLink name={f.first.artist} />, on {shortDay(new Date(f.first.at).toISOString().slice(0, 10))}.</span></li>
            )}
            {(f.milestones ?? []).map((m) => {
              const x = milestoneText(m);
              return <li key={`${m.kind}${m.n}${m.artist}`}><strong>{x.head}</strong><span>{x.body}</span></li>;
            })}
            {f.daysListened != null && f.daysListened > 1 && (
              <li><strong>{n(Math.round(t.listens / f.daysListened))} a day</strong><span>Songs on a day you listen to music.</span></li>
            )}
          </ul>
        </section>
      </div>

      {recap && <Recap data={data} year={data.period} onClose={() => setRecap(false)} />}
      <footer className="st-foot">
        <span>From {sources.map(([s, v]) => `${SOURCE_NAME[s] ?? s} (${n(v)})`).join(", ")}.</span>
        {t.estimated && <span>Last.fm and ListenBrainz don't say how long a song played, so time is estimated at about 3½ minutes a listen.</span>}
        <Link to="/import/history">Import more history</Link>
      </footer>
    </div>
  );
}

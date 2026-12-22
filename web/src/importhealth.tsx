// The Health tab on the Import page: which imports didn't work, why in plain words, and a button
// to try again. Albums still missing songs come first; ones another copy has since sorted out
// are kept below for the curious.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type FailedCopy, type HealthAlbum, type ImportHealth } from "./api.ts";
import { stageLine } from "./activity.tsx";
import { Cover } from "./components.tsx";
import { CopiesSheet } from "./copies.tsx";
import { ago, plural, untilText } from "./format.ts";
import * as I from "./icons.tsx";
import { ImportCard, sameQuestion } from "./imports.tsx";
import { refreshLibrary } from "./library.ts";
import { AlbumLink, ArtistLink } from "./names.tsx";
import { Link, albumPath } from "./router.tsx";
import { toast } from "./toast.ts";

const busy = (h: ImportHealth | null) => Boolean(h && h.trying.length + h.working.length);
// Imports you've asked to try again from here, to say so once they're in.
const asked = new Set<string>();

// Kept fresh for the whole Import page, so the tab can carry its count.
export function useImportHealth() {
  const [health, setHealth] = useState<ImportHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      const next = await api.importHealth();
      setHealth(next); setFailed(false);
      for (const i of next.added) if (asked.delete(i.id)) { toast(i.note ?? "That import worked this time"); void refreshLibrary().catch(() => {}); }
    } catch { setFailed(true); }
  }, []);
  const fast = busy(health);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), fast ? 3000 : 30000);
    return () => clearInterval(timer);
  }, [load, fast]);
  return { health, failed, load };
}
export const needsHand = (h: ImportHealth | null) => (h ? h.stuck.length + h.imports.length : 0);

// Copies that failed for the same reason, together: it's explained once, with their names under it.
function byReason(copies: FailedCopy[]) {
  const groups = new Map<string, FailedCopy[]>();
  for (const c of copies) groups.set(c.reason.title, [...(groups.get(c.reason.title) ?? []), c]);
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

function Reasons({ copies }: { copies: FailedCopy[] }) {
  return (
    <ul className="reasons">
      {byReason(copies).map((group) => (
        <li key={group[0].reason.title}>
          <p><strong>{group[0].reason.title}</strong>{group.length > 1 && <span className="reason-count">{group.length} copies</span>}</p>
          <p>{group[0].reason.detail}</p>
          <details>
            <summary>Technical details</summary>
            <ul>
              {group.map((c) => (
                <li key={c.id}>
                  <code>{c.release}</code>
                  <span>{[c.source, ago(c.at)].filter(Boolean).join(" · ")}</span>
                  {c.technical && <span>{c.technical}</span>}
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

function AlbumHead({ item, line }: { item: HealthAlbum; line: string }) {
  return (
    <header className="missing-top">
      <div className="missing-album stretch-box">
        <Cover src={item.album.cover} size={120} />
        <span>
          <Link to={albumPath(item.album.id)} className="stretch"><strong>{item.album.title}</strong></Link>
          <span><ArtistLink name={item.album.artist} /> · {line}</span>
        </span>
      </div>
    </header>
  );
}

// What the button will do, so it's no surprise when the same copies aren't tried again.
function retryHint(copies: FailedCopy[]) {
  const again = copies.filter((c) => c.again).length;
  if (!again) return `Searches for new copies. ${copies.length === 1 ? "This one" : "These"} would only fail the same way.`;
  return again === copies.length ? `Searches for new copies and gives ${again === 1 ? "this one" : "these"} another go.`
    : `Searches for new copies and gives ${again} of these another go.`;
}

function StuckCard({ item, onChanged }: { item: ImportHealth["stuck"][number]; onChanged: () => Promise<void> }) {
  const [working, setWorking] = useState(false);
  const [copies, setCopies] = useState(false);
  const retry = async () => {
    setWorking(true);
    try { await api.retryAlbum(item.album.id); toast(`Trying again for ${item.album.title}`); await onChanged(); void refreshLibrary().catch(() => {}); }
    catch (e) { toast((e as Error).message); }
    finally { setWorking(false); }
  };
  return (
    <article className="missing-card health-card later">
      <AlbumHead item={item} line={`${plural(item.songs, "song")} missing`} />
      <div className="missing-why">
        <p>{item.copies.length === 1 ? "The copy Lodestar tried" : `All ${item.copies.length} copies Lodestar tried`} didn't work. It looks again by itself {untilText(item.retryAt)}.</p>
      </div>
      <Reasons copies={item.copies} />
      <div className="waiting-actions">
        <button type="button" className="ghost small lit" disabled={working} onClick={() => void retry()}>{working ? "Asking…" : "Try again now"}</button>
        <button type="button" className="text-button" onClick={() => setCopies(true)}>Choose a copy yourself</button>
      </div>
      <p className="health-hint">{retryHint(item.copies)}</p>
      {copies && (
        <CopiesSheet albumId={item.album.id} title={item.album.title} artist={item.album.artist}
          onClose={() => setCopies(false)} onChanged={() => { void onChanged(); }} />
      )}
    </article>
  );
}

function TryingRow({ item }: { item: ImportHealth["trying"][number] }) {
  return (
    <li className="recent-row">
      <Link to={albumPath(item.album.id)} className="recent-cover" aria-hidden tabIndex={-1}><Cover src={item.album.cover} size={120} /></Link>
      <span className="recent-text">
        <span className="recent-title"><AlbumLink id={item.album.id} title={item.album.title} /><span><ArtistLink name={item.album.artist} /></span></span>
        <span>{stageLine(item.stage)}</span>
      </span>
      <span className="pulse" aria-hidden />
    </li>
  );
}

function SortedRow({ item }: { item: ImportHealth["sorted"][number] }) {
  const [open, setOpen] = useState(false);
  const n = item.copies.length === 1 ? "1 copy" : `${item.copies.length} copies`;
  return (
    <li className="health-sorted">
      <div className="recent-row">
        <Link to={albumPath(item.album.id)} className="recent-cover" aria-hidden tabIndex={-1}><Cover src={item.album.cover} size={120} /></Link>
        <span className="recent-text">
          <span className="recent-title"><AlbumLink id={item.album.id} title={item.album.title} /><span><ArtistLink name={item.album.artist} /></span></span>
          <span>{n} didn't work{item.plays ? ", then another did" : "; you've unstarred it since"}. <button type="button" className="text-button inline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "See why"}</button></span>
        </span>
        <time>{ago(item.at)}</time>
      </div>
      {open && <Reasons copies={item.copies} />}
    </li>
  );
}

const SORTED_SHOWN = 6;

export function HealthPanel({ health, failed, load }: ReturnType<typeof useImportHealth>) {
  const [all, setAll] = useState(false);
  // The library catches up when an album that was being tried again leaves that list.
  const trying = health?.trying.length ?? 0;
  const before = useRef(trying);
  useEffect(() => {
    if (trying < before.current) void refreshLibrary().catch(() => {});
    before.current = trying;
  }, [trying]);

  if (!health) return <p className="activity-quiet">{failed ? "Couldn't load this just now. Trying again…" : <><span className="pulse" aria-hidden />Loading</>}</p>;
  const hand = needsHand(health);
  const tried = health.worked + health.failed;
  const changed = async () => { await load(); };
  const sorted = all ? health.sorted : health.sorted.slice(0, SORTED_SHOWN);

  return (
    <>
      <p className="import-lede">
        {!tried ? "Nothing has been imported in the last 30 days." : health.failed
          ? `${health.worked} of the last ${tried} copies worked. When one doesn't, Lodestar moves on to the next by itself, so most of these need nothing from you.`
          : `All ${tried} copies tried in the last 30 days worked.`}
      </p>

      <section className="import-section">
        <h2>Needs a hand {hand > 0 && <span className="count">{hand}</span>}</h2>
        {!hand && <p className="activity-quiet"><I.Mark size={16} /> Nothing's stuck.</p>}
        {hand > 0 && (
          <div className="import-cards health-cards">
            {sameQuestion(health.imports).map((g) => <ImportCard key={g[0].id} items={g} onChanged={() => void changed()} onRetried={(id) => asked.add(id)} />)}
            {health.stuck.map((s) => <StuckCard key={s.album.id} item={s} onChanged={changed} />)}
          </div>
        )}
        {health.unfound > 0 && (
          <p className="health-hint">
            {plural(health.unfound, "more album")} {health.unfound === 1 ? "has" : "have"} no copy yet, but nothing failed: none has turned up. <Link to="/library?show=missing">See what's missing</Link>
          </p>
        )}
      </section>

      {health.trying.length + health.working.length > 0 && (
        <section className="import-section">
          <h2>Trying now</h2>
          <ol className="recent">
            {health.working.map((i) => (
              <li key={i.id} className="recent-row">
                <span className="recent-dot busy" aria-hidden><span className="pulse" /></span>
                <span className="recent-text"><code className="recent-name" title={i.name}>{i.name}</code><span>{i.status === "importing" ? "Importing in InfiniDysk" : "Working out which album it is"}</span></span>
              </li>
            ))}
            {health.trying.map((t) => <TryingRow key={t.album.id} item={t} />)}
          </ol>
        </section>
      )}

      {health.sorted.length > 0 && (
        <section className="import-section">
          <h2>Sorted without you</h2>
          <ol className="recent">{sorted.map((s) => <SortedRow key={s.album.id} item={s} />)}</ol>
          {health.sorted.length > SORTED_SHOWN && (
            <button type="button" className="text-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${health.sorted.length}`}</button>
          )}
        </section>
      )}

      {health.reasons.length > 0 && (
        <section className="import-section">
          <h2>What usually goes wrong</h2>
          <dl className="health-tally">
            {health.reasons.map((r) => <div key={r.kind}><dt>{r.title}</dt><dd>{r.count}</dd></div>)}
          </dl>
        </section>
      )}
    </>
  );
}

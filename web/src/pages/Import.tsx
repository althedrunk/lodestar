// Import: bringing in music Lodestar didn't find itself. Drop NZBs here (or add them to the
// lodestar category in InfiniDysk); Lodestar works out the album, or asks you when it isn't sure.
import { useGlide } from "../motion.ts";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { api, type Import, type Lookalike } from "../api.ts";
import { Cover } from "../components.tsx";
import { ago } from "../format.ts";
import { useTitle } from "../hooks.ts";
import * as I from "../icons.tsx";
import { HistoryPanel } from "../history.tsx";
import { ImportCard, LookalikeCard } from "../imports.tsx";
import { refreshLibrary } from "../library.ts";
import { Link, albumPath, useLocation } from "../router.tsx";
import { toast } from "../toast.ts";
import { ArtistLink } from "../names.tsx";

// One drop of NZBs, followed to the end: sent to InfiniDysk, then each import worked out.
// Kept outside the page so it's still there when you come back to it.
type Batch = { total: number; sending: number; ids: string[]; failed: { name: string; error: string }[] };
// Kept for this tab too, so a reload doesn't lose it.
let lastBatch: Batch | null = (() => { try { return JSON.parse(sessionStorage.getItem("lodestar.importBatch") ?? "null") as Batch | null; } catch { return null; } })();
function saveBatch(next: Batch | null) {
  lastBatch = next;
  try { if (next) sessionStorage.setItem("lodestar.importBatch", JSON.stringify(next)); else sessionStorage.removeItem("lodestar.importBatch"); } catch { /* private mode */ }
}

// Imports asking the same thing share one card: same suggestions, or the same problem.
function sameQuestion(items: Import[]): Import[][] {
  const groups = new Map<string, Import[]>();
  for (const i of items) {
    const key = i.status === "needs-you"
      ? `n:${i.suggestions.map((s) => s.albumId).sort().join(",")}:${i.album?.id ?? ""}`
      : `f:${i.note ?? ""}`;
    // No guesses at all: "Artist - Album - Song" names from one album still belong together.
    const parts = i.name.split(/\s+-\s+/);
    if (i.songs?.length) { groups.set(`solo:${i.id}`, [i]); continue; }
    const empty = i.status === "needs-you" && !i.suggestions.length && !i.album;
    const at = empty ? (parts.length >= 3 ? `s:${parts.slice(0, 2).join(" - ").toLowerCase()}` : `solo:${i.id}`) : key;
    groups.set(at, [...(groups.get(at) ?? []), i]);
  }
  return [...groups.values()];
}

const working = (i: Import) => i.status === "importing" || i.status === "checking";
const songsIn = (note: string | null) => Number(note?.match(/(\d+) songs?/)?.[1] ?? 0);
const plural = (n: number, word: string) => `${n.toLocaleString("en-GB")} ${word}${n === 1 ? "" : "s"}`;

function DropArea({ batch, items, onFiles, onClear }: {
  batch: Batch | null; items: Import[] | null; onFiles: (files: File[]) => void; onClear: () => void;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const onDrop = (event: DragEvent) => { event.preventDefault(); setOver(false); onFiles([...event.dataTransfer.files]); };
  const picker = (
    <input ref={input} type="file" accept=".nzb,application/x-nzb" multiple hidden
      onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; onFiles(files); }} />
  );

  let content;
  if (!batch) {
    content = (
      <>
        <span className="dropzone-icon" aria-hidden><I.Inbox size={28} /></span>
        <strong>Drop NZB files here</strong>
        <span>One album or a whole pile of them</span>
        <button type="button" className="ghost small" onClick={() => input.current?.click()}>Choose files</button>
      </>
    );
  } else {
    const mine = new Map((items ?? []).map((i) => [i.id, i]));
    const ours = batch.ids.map((id) => mine.get(id)).filter(Boolean) as Import[];
    const done = ours.filter((i) => !working(i));
    const added = done.filter((i) => i.status === "adopted");
    const asking = done.filter((i) => i.status === "needs-you").length;
    const broke = done.filter((i) => i.status === "failed").length + batch.failed.length;
    const songs = added.reduce((n, i) => n + songsIn(i.note), 0);
    const sending = batch.sending < batch.total;
    const finished = !sending && done.length >= batch.ids.length;
    const progress = sending ? batch.sending / batch.total : batch.ids.length ? done.length / batch.ids.length : 1;
    const outcome = [
      added.length ? `${plural(songs, "song")} added` : null,
      asking ? `${asking} need${asking === 1 ? "s" : ""} you` : null,
      broke ? `${broke} didn't work` : null,
    ].filter(Boolean).join(" · ");
    content = (
      <>
        <span className={`dropzone-icon ${finished ? "done" : "busy"}`} aria-hidden>{finished ? <I.Tick size={26} /> : <I.Inbox size={28} />}</span>
        <strong aria-live="polite">
          {sending ? `Sending ${batch.sending + 1} of ${batch.total}`
            : finished ? (batch.ids.length ? `${plural(batch.ids.length, "NZB")} imported` : "Nothing was sent")
            : `Importing ${done.length + 1} of ${batch.ids.length}`}
        </strong>
        {!finished && <span className="dropzone-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${Math.max(4, progress * 100)}%` }} /></span>}
        <span>{finished ? (outcome || "Nothing new in them") : outcome || "You can leave this page; it carries on"}</span>
        {batch.failed.length > 0 && <span className="dropzone-fail">{batch.failed[0].name}: {batch.failed[0].error}{batch.failed.length > 1 ? ` (and ${batch.failed.length - 1} more)` : ""}</span>}
        {finished && (
          <span className="dropzone-actions">
            <button type="button" className="ghost small" onClick={() => input.current?.click()}>Add more</button>
            <button type="button" className="ghost small quiet" onClick={onClear}>Done</button>
          </span>
        )}
      </>
    );
  }
  return (
    <div className={`dropzone ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      {content}{picker}
    </div>
  );
}

// Imports next to each other for the same album read as one line: "11 songs added from 11 NZBs".
type Group = { key: string; items: Import[] };
function groupRecent(items: Import[]): Group[] {
  const groups: Group[] = [];
  for (const item of items) {
    const last = groups.at(-1)?.items[0];
    // Same album, same kind of change, and close together in time.
    const kind = (i: Import) => (i.note?.startsWith("Now playing") ? "swap" : "add");
    const together = last && item.status === "adopted" && last.status === "adopted" && item.album && last.album?.id === item.album.id
      && kind(item) === kind(last) && Math.abs(groups.at(-1)!.items.at(-1)!.at - item.at) < 15 * 60_000;
    if (together) groups.at(-1)!.items.push(item);
    else groups.push({ key: item.id, items: [item] });
  }
  return groups;
}

function RecentRow({ group }: { group: Group }) {
  const [open, setOpen] = useState(false);
  const first = group.items[0];
  const many = group.items.length > 1;
  const songs = group.items.reduce((n, i) => n + songsIn(i.note), 0);
  const swapped = group.items.some((i) => i.note?.startsWith("Now playing"));
  if (first.status === "adopted" && first.album) {
    return (
      <li className="recent-row">
        <Link to={albumPath(first.album.id)} className="recent-cover" aria-hidden tabIndex={-1}><Cover src={first.album.cover} size={120} /></Link>
        <span className="recent-text">
          <span className="recent-title"><Link to={albumPath(first.album.id)}>{first.album.title}</Link><span><ArtistLink name={first.album.artist} /></span></span>
          <span>
            {swapped ? `${plural(songs, "song")} now ${songs === 1 ? "plays" : "play"}` : `${plural(songs, "song")} added`}
            {many ? <> from <button type="button" className="text-button inline" aria-expanded={open} onClick={() => setOpen(!open)}>{plural(group.items.length, "NZB")}</button></>
              : <> from <code title={first.name}>{first.name}</code></>}
          </span>
          {open && <ul className="recent-names">{group.items.map((i) => <li key={i.id}><code>{i.name}</code></li>)}</ul>}
        </span>
        <time>{ago(first.at)}</time>
      </li>
    );
  }
  return (
    <li className={`recent-row ${first.status}`}>
      <span className="recent-dot" aria-hidden />
      <span className="recent-text">
        <code className="recent-name" title={first.name}>{first.name}</code>
        <span>{first.status === "ignored" ? "Ignored" : first.status === "removed" ? "Removed from InfiniDysk" : first.note}</span>
      </span>
      <time>{ago(first.at)}</time>
    </li>
  );
}

function WorkingRow({ item }: { item: Import }) {
  return (
    <li className="recent-row">
      <span className="recent-dot busy" aria-hidden><span className="pulse" /></span>
      <span className="recent-text">
        <code className="recent-name" title={item.name}>{item.name}</code>
        <span>{item.status === "importing" ? "Importing in InfiniDysk" : "Working out which album it is"}</span>
      </span>
      <time>{ago(item.at)}</time>
    </li>
  );
}

const RECENT_SHOWN = 8;

// Two kinds of import: music (NZBs) and listening history (for Stats).
export function ImportPage() {
  const history = useLocation().pathname.startsWith("/import/history");
  const tabGlide = useGlide<HTMLElement>(history);
  useTitle(history ? "Import listening history" : "Import");
  return (
    <div className="page import-page">
      <header className="import-head">
        <h1 className="page-title">Import</h1>
        <nav className="import-tabs glide" aria-label="What to import" ref={tabGlide}>
          <Link to="/import" className={history ? "" : "on"} aria-current={history ? undefined : "page"}><I.Inbox size={16} />Music</Link>
          <Link to="/import/history" className={history ? "on" : ""} aria-current={history ? "page" : undefined}><I.Clock size={16} />Listening history</Link>
        </nav>
      </header>
      <div className="tab-panel" key={history ? "history" : "music"}>{history ? <HistoryPanel /> : <MusicImports />}</div>
    </div>
  );
}

function MusicImports() {
  const [items, setItems] = useState<Import[] | null>(null);
  const [lookalikes, setLookalikes] = useState<Lookalike[]>([]);
  const [batch, setBatchState] = useState<Batch | null>(lastBatch);
  const [all, setAll] = useState(false);
  const setBatch = (next: Batch | null) => { saveBatch(next); setBatchState(next); };

  const load = useCallback(async () => {
    try {
      const fresh = await api.imports();
      setItems(fresh.items);
      setLookalikes(fresh.lookalikes ?? []);
    } catch { /* keep what we had */ }
  }, []);

  // Refresh often while something is on its way, gently otherwise.
  const busy = Boolean(items?.some(working)) || Boolean(batch && batch.sending < batch.total);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), busy ? 3000 : 30000);
    return () => clearInterval(timer);
  }, [load, busy]);

  async function send(files: File[]) {
    const nzbs = files.filter((f) => /\.nzb$/i.test(f.name));
    if (!nzbs.length) { toast("Choose .nzb files"); return; }
    // Dropping more while a batch is going adds to it; after it's finished, a new one starts.
    const before = lastBatch;
    const carry = before && (before.sending < before.total || before.ids.some((id) => items?.find((i) => i.id === id && working(i))));
    let current: Batch = carry && before ? { ...before, total: before.total + nzbs.length } : { total: nzbs.length, sending: 0, ids: [], failed: [] };
    setBatch(current);
    for (const file of nzbs) {
      try {
        const { id } = await api.uploadLooseNzb(file);
        current = { ...lastBatch!, sending: lastBatch!.sending + 1, ids: [...lastBatch!.ids, id] };
      } catch (e) {
        current = { ...lastBatch!, sending: lastBatch!.sending + 1, failed: [...lastBatch!.failed, { name: file.name, error: (e as Error).message }] };
      }
      setBatch(current);
    }
    await load();
  }

  const changed = () => { void load(); void refreshLibrary().catch(() => {}); };
  // When a batch finishes, the library catches up with the songs it added.
  const finishedBefore = useRef(false);
  const inBatch = new Set(batch?.ids ?? []);
  const batchDone = Boolean(batch && batch.sending >= batch.total && items && batch.ids.every((id) => !items.find((i) => i.id === id && working(i))));
  useEffect(() => {
    if (batchDone && !finishedBefore.current) void refreshLibrary().catch(() => {});
    finishedBefore.current = batchDone;
  }, [batchDone]);

  const needsYou = items?.filter((i) => i.status === "needs-you") ?? [];
  const elsewhere = items?.filter((i) => working(i) && !inBatch.has(i.id)) ?? [];
  const failed = items?.filter((i) => i.status === "failed") ?? [];
  const groups = groupRecent(items?.filter((i) => i.status === "adopted" || i.status === "ignored" || i.status === "removed") ?? []);
  const shown = all ? groups : groups.slice(0, RECENT_SHOWN);

  return (
    <>
      <p className="import-lede">Bring in music Lodestar didn't find for you. It works out which album it is and adds the songs to your stars.</p>

      <div className="import-top">
        <DropArea batch={batch} items={items} onFiles={(f) => void send(f)} onClear={() => setBatch(null)} />
        <ol className="how">
          <li><span>1</span><div><strong>Add an NZB</strong><p>Drop it here, or add it to the <code>lodestar</code> category in InfiniDysk.</p></div></li>
          <li><span>2</span><div><strong>Lodestar works out the album</strong><p>From the files' tags and the release name. If it isn't sure, it asks you below.</p></div></li>
          <li><span>3</span><div><strong>The songs join your stars</strong><p>The ones you've starred from it, or all of it if you haven't starred any. Songs you already have keep their copy.</p></div></li>
        </ol>
      </div>

      {needsYou.length + lookalikes.length > 0 && (
        <section className="import-section">
          <h2>Needs you <span className="count">{needsYou.length + lookalikes.length}</span></h2>
          <div className="import-cards">
            {lookalikes.map((l) => <LookalikeCard key={`l${l.id}`} item={l} onChanged={changed} />)}
            {sameQuestion(needsYou).map((g) => <ImportCard key={g[0].id} items={g} onChanged={changed} />)}
          </div>
        </section>
      )}
      {failed.length > 0 && (
        <section className="import-section">
          <h2>Didn't work</h2>
          <div className="import-cards">{sameQuestion(failed).map((g) => <ImportCard key={g[0].id} items={g} onChanged={changed} />)}</div>
        </section>
      )}
      {elsewhere.length > 0 && (
        <section className="import-section">
          <h2>In progress</h2>
          <ol className="recent">{elsewhere.map((i) => <WorkingRow key={i.id} item={i} />)}</ol>
        </section>
      )}
      <section className="import-section">
        <h2>Recent</h2>
        {!items && <p className="activity-quiet"><span className="pulse" aria-hidden />Loading</p>}
        {items && !groups.length && <p className="activity-quiet">Nothing imported yet.</p>}
        {groups.length > 0 && <ol className="recent">{shown.map((g) => <RecentRow key={g.key} group={g} />)}</ol>}
        {groups.length > RECENT_SHOWN && (
          <button type="button" className="text-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${groups.length}`}</button>
        )}
      </section>
    </>
  );
}

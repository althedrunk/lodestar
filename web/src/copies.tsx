// The Copies sheet on an album: every copy found, the one you're hearing, and ways to put
// a wrong match right (use a different copy, block one, search again).
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type Copies, type Copy } from "./api.ts";
import * as I from "./icons.tsx";
import { NzbButton } from "./components.tsx";
import { refreshLibrary } from "./library.ts";
import { toast } from "./toast.ts";
import { ArtistLink } from "./names.tsx";

const sizeText = (bytes: number | null) => !bytes ? null : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
const kindText = (c: Copy) => c.format === "flac" ? (c.hires ? "Hi-Res" : "Lossless")
  : c.format === "mp3" ? `MP3${c.bitrate ? ` ${c.bitrate}` : ""}` : c.format === "m4a" ? "AAC" : "Unknown format";

function ago(ms: number) {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

type Ask = { id: string; action: "use" | "block" } | null;

function CopyRow({ copy, busy, ask, setAsk, canUse, hasCurrent, act }: {
  copy: Copy; busy: boolean; ask: Ask; setAsk: (a: Ask) => void; canUse: boolean; hasCurrent: boolean;
  act: (copy: Copy, action: "use" | "block" | "unblock") => void;
}) {
  const asking = ask?.id === copy.id ? ask.action : null;
  const inUse = copy.status === "in-use";
  const blocked = copy.status === "blocked";
  return (
    <li className={`copy ${inUse ? "in-use" : ""} ${blocked ? "blocked" : ""}`}>
      <div className="copy-tags">
        <span className={`copy-kind ${copy.format === "flac" ? "lossless" : ""}`}>{kindText(copy)}</span>
        {inUse && <span className="copy-tag on">In use</span>}
        {copy.chosen && <span className="copy-tag on">Your choice</span>}
        {copy.suggested && <span className="copy-tag pick">Lodestar's pick</span>}
        {copy.status === "importing" && <span className="copy-tag busy"><span className="pulse" aria-hidden />Importing</span>}
        {copy.status === "failed" && <span className="copy-tag warn">Didn't work</span>}
        {blocked && <span className="copy-tag warn">Blocked</span>}
        {copy.otherEdition && <span className="copy-tag">Different edition</span>}
      </div>
      <code className="copy-name">{copy.release}</code>
      <span className="copy-meta">{[copy.source, sizeText(copy.size)].filter(Boolean).join(" · ")}</span>
      {copy.error && <span className="copy-error">{copy.error}</span>}

      {asking ? (
        <div className="copy-confirm" role="group" aria-label="Confirm">
          <span>{asking === "use"
            ? "Switch to this copy? Your songs from this album pause for a moment while it imports."
            : "Block this copy? Lodestar will let it go and find another."}</span>
          <div className="copy-actions">
            <button type="button" className="ghost small lit" disabled={busy} onClick={() => act(copy, asking)}>{asking === "use" ? "Switch" : "Block"}</button>
            <button type="button" className="ghost small" onClick={() => setAsk(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="copy-actions">
          {!inUse && !blocked && (
            <button type="button" className="ghost small" disabled={busy || !canUse || copy.status === "importing"}
              onClick={() => (hasCurrent ? setAsk({ id: copy.id, action: "use" }) : act(copy, "use"))}>
              Use this copy
            </button>
          )}
          {blocked
            ? <button type="button" className="ghost small" disabled={busy} onClick={() => act(copy, "unblock")}>Unblock</button>
            : <button type="button" className={`ghost small ${inUse ? "" : "quiet"}`} disabled={busy}
                onClick={() => (inUse ? setAsk({ id: copy.id, action: "block" }) : act(copy, "block"))}>
                {inUse ? "Wrong copy? Block it" : "Block"}
              </button>}
        </div>
      )}
    </li>
  );
}

export function CopiesSheet({ albumId, title, artist, onClose, onChanged }:
  { albumId: string; title: string; artist: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Copies | null>(null);
  const [searching, setSearching] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const body = useRef<HTMLDivElement>(null);

  const load = useCallback(async (fresh: boolean) => {
    setSearching(true); setFailed(null);
    try { setData(await api.copies(albumId, fresh)); }
    catch (e) { setFailed((e as Error).message); }
    finally { setSearching(false); }
  }, [albumId]);

  useEffect(() => {
    void load(false);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [load, onClose]);

  async function act(copy: Copy, action: "use" | "block" | "unblock") {
    setBusy(true);
    try {
      if (action === "use") await api.useCopy(albumId, copy.id);
      else await api.blockCopy(albumId, copy.id, action === "block");
      toast(action === "use" ? "Switching to that copy" : action === "block" ? "Copy blocked" : "Copy unblocked");
      setAsk(null);
      await Promise.all([load(false), refreshLibrary().catch(() => {})]);
      // The copy you just chose moves to the top: bring it into view.
      body.current?.scrollTo({ top: 0, behavior: "smooth" });
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    try {
      await api.uploadNzb(albumId, file);
      toast("Uploaded. Importing your copy now.");
      await Promise.all([load(false), refreshLibrary().catch(() => {})]);
      body.current?.scrollTo({ top: 0, behavior: "smooth" });
      onChanged();
    } catch (e) { toast((e as Error).message); }
  }

  const copies = data?.copies ?? [];
  // The copy you're hearing and any on its way sit together at the top.
  const current = copies.filter((c) => c.status === "in-use" || c.status === "importing");
  const others = copies.filter((c) => c.status !== "in-use" && c.status !== "importing");
  const canUse = (data?.starred ?? 0) > 0;
  const row = (c: Copy) => <CopyRow key={c.id} copy={c} busy={busy} ask={ask} setAsk={setAsk} canUse={canUse} hasCurrent={current.some((c) => c.status === "in-use")} act={(x, a) => void act(x, a)} />;

  // Drawn on <body>: inside the page, its slide-in animation would pin the drawer to the page.
  return createPortal(
    <div className="activity-layer" onClick={onClose}>
      <aside className="activity copies" role="dialog" aria-label={`Copies of ${title}`} onClick={(event) => event.stopPropagation()}>
        <header className="activity-head">
          <div>
            <h2>Copies</h2>
            <p>{title} · <ArtistLink name={artist} onClick={onClose} /></p>
          </div>
          <button type="button" className="icon round" aria-label="Close" onClick={onClose}><I.Back style={{ rotate: "180deg" }} /></button>
        </header>
        <div className="activity-body" ref={body}>
          <p className="copies-intro">Lodestar picks the best copy for you. If a song sounds wrong or is missing, use a different copy or block this one.</p>
          {!canUse && data && <p className="copies-intro strong">Star songs on this album first, then choose which copy they come from.</p>}
          {canUse && (
            <div className="own-copy">
              <span>Have your own copy?</span>
              <NzbButton disabled={busy} onFile={upload} />
            </div>
          )}

          {searching && !data && (
            <div className="copies-wait"><span className="pulse" aria-hidden />Searching for copies. This can take up to a minute.</div>
          )}
          {failed && !data && (
            <div className="copies-wait">Couldn't search just now: {failed}
              <button type="button" className="ghost small" onClick={() => void load(true)}>Try again</button></div>
          )}

          {data && (
            <>
              {current.length > 0 && (
                <section>
                  <h3>Current copy</h3>
                  <ol className="copy-list">{current.map(row)}</ol>
                </section>
              )}
              <section>
                <h3>{current.length ? "Other copies" : "Copies found"} {others.length > 0 && <span className="count">{others.length}</span>}</h3>
                {others.length === 0 && <p className="activity-quiet">No {current.length ? "other " : ""}copies found. Try searching again later.</p>}
                <ol className="copy-list">{others.map(row)}</ol>
              </section>
            </>
          )}
        </div>
        <footer className="copies-foot">
          <span>{data?.searchedAt ? `Searched ${ago(data.searchedAt)}` : ""}</span>
          <button type="button" className="ghost small" disabled={searching} onClick={() => void load(true)}>
            {searching && data ? <><span className="pulse" aria-hidden />Searching</> : "Search again"}
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}

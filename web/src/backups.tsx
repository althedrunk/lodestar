// Settings → Backups: when the last one was made, making one now, and going back to one.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, SignedOut, type Backup, type BackupKind, type Backups } from "./api.ts";
import { ago, plural } from "./format.ts";
import { toast } from "./toast.ts";

type RowType = (props: { title: string; detail?: ReactNode; children?: ReactNode }) => ReactNode;

const KIND: Record<BackupKind, string> = { nightly: "Nightly", manual: "Made by you", "before-restore": "Before a restore", uploaded: "From a file" };
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const holds = (b: Backup) => `${b.stars.toLocaleString("en-GB")} ${b.stars === 1 ? "star" : "stars"}, ${b.listens.toLocaleString("en-GB")} ${b.listens === 1 ? "listen" : "listens"}`;
const size = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SHOWN = 5;

// Lodestar restarts to finish a restore. Waits for the new start, then loads the page afresh.
async function comeBack(before: number | undefined): Promise<boolean> {
  for (let tries = 0; tries < 90; tries++) {
    await wait(1000);
    const started = await api.setup().then((s) => s.startedAt, () => undefined);
    if (started !== undefined && started !== before) { location.reload(); return true; }
  }
  return false;
}

export function BackupSettings({ Row }: { Row: RowType }) {
  const [data, setData] = useState<Backups | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"making" | "sending" | "restoring" | "stuck" | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [everything, setEverything] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setData(await api.backups()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function make() {
    setBusy("making");
    try { await api.backUp(); toast("Backed up"); await load(); } catch (e) { toast((e as Error).message); }
    setBusy(null);
  }

  async function send(file: File) {
    setBusy("sending");
    try {
      const added = await api.uploadBackup(file);
      await load();
      setEverything(true);
      setAsking(added.name);
    } catch (e) { toast((e as Error).message); }
    setBusy(null);
  }

  async function restore(name: string) {
    setBusy("restoring");
    try {
      const before = (await api.setup()).startedAt;
      await api.restoreBackup(name);
      if (!(await comeBack(before))) setBusy("stuck");
    } catch (e) {
      if (!(e instanceof SignedOut)) toast((e as Error).message);
      setBusy(null);
      setAsking(null);
    }
  }

  if (busy === "restoring" || busy === "stuck") return (
    <Row title={busy === "stuck" ? "Lodestar hasn't come back yet" : "Restoring"}
      detail={busy === "stuck" ? "The restore is ready and finishes when Lodestar starts. Start its container, then reload this page." : "Lodestar is restarting with your backup. This page reloads by itself in a few seconds."}>
      {busy === "restoring" && <span className="pulse" aria-hidden />}
    </Row>
  );
  if (!data) return <Row title={failed ? "Couldn't load your backups" : "Loading"}>{failed && <button type="button" className="ghost small" onClick={() => void load()}>Try again</button>}</Row>;

  const latest = data.items.find((b) => b.kind !== "uploaded");
  // One you're being asked about stays in view, wherever it falls in the list.
  const items = everything ? data.items : data.items.filter((b, i) => i < SHOWN || b.name === asking);
  return (
    <>
      <Row title={latest ? `Last backup ${ago(latest.at)}` : "No backups yet"}
        detail={data.problem
          ? <span className="hist-warn">The last nightly backup didn't work: {data.problem.text}. Lodestar tries again every hour.</span>
          : `Next one at ${clock(data.next)}. Lodestar keeps the last 14 nights, then one a month for a year.`}>
        <button type="button" className="ghost small" disabled={busy !== null} onClick={() => void make()}>
          {busy === "making" ? <><span className="pulse" aria-hidden />Backing up</> : "Back up now"}
        </button>
      </Row>
      {data.items.length > 0 && (
        <ol className="backups" aria-label="Your backups">
          {items.map((b) => (
            <li key={b.name} className="set-row">
              {asking === b.name ? (
                <>
                  <div className="set-row-text">
                    <span className="set-row-title">{b.kind === "uploaded" ? `Go back to the file you added ${when(b.at)}?` : `Go back to ${when(b.at)}?`}</span>
                    <span className="set-row-detail">Your stars, history, settings and password go back to how they were then ({holds(b)}). Lodestar backs up what you have now first, then restarts, which stops any music playing.</span>
                  </div>
                  <div className="set-row-control">
                    <button type="button" className="ghost small lit" disabled={busy !== null} onClick={() => void restore(b.name)}>Restore</button>
                    <button type="button" className="ghost small quiet" onClick={() => setAsking(null)}>Cancel</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="set-row-text">
                    <span className="set-row-title">{when(b.at)}</span>
                    <span className="set-row-detail">{KIND[b.kind]} · {holds(b)} · {size(b.size)}</span>
                  </div>
                  <div className="set-row-control">
                    <a className="ghost small quiet" href={api.backupUrl(b.name)} download={b.name} aria-label={`Download the backup from ${when(b.at)}`}>Download</a>
                    <button type="button" className="ghost small" disabled={busy !== null} onClick={() => setAsking(b.name)} aria-label={`Restore the backup from ${when(b.at)}`}>Restore</button>
                  </div>
                </>
              )}
            </li>
          ))}
          {items.length < data.items.length && (
            <li className="backups-more"><button type="button" className="text-button" onClick={() => setEverything(true)}>Show {plural(data.items.length - items.length, "older backup")}</button></li>
          )}
        </ol>
      )}
      <Row title="Restore from a file" detail="Use a backup you downloaded, on this server or a new one. You choose whether to restore it after it's checked.">
        <button type="button" className="ghost small" disabled={busy !== null} onClick={() => input.current?.click()}>
          {busy === "sending" ? <><span className="pulse" aria-hidden />Checking</> : "Choose file"}
        </button>
        <input ref={input} type="file" accept=".gz,.sqlite,application/gzip" hidden
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void send(file); }} />
      </Row>
      <p className="set-note backups-note">
        {data.sameDisk && "These backups are on the same disk as Lodestar, so they won't survive that disk failing. Download one now and then, or set BACKUP_DIR to a folder on another disk. "}
        Backups hold your account and the keys to your connected services, so keep downloads private.
      </p>
    </>
  );
}

// Everything Lodestar asks of InfiniDysk goes through here: its SABnzbd API to add a release
// and follow its import, and its own API to list and remove files.
import path from "node:path";
import { dysk } from "./connections.ts";
import { request, requestJson } from "./http.ts";

// Read on every call, so a connection changed in Settings takes effect straight away.
const category = () => dysk().category;

interface SabResponse { status?: boolean; error?: string }
export interface SabSlot {
  nzo_id: string; status: string; name?: string; filename?: string; storage?: string; fail_message?: string; percentage?: string;
  category?: string; completed?: number;
}

async function sab<T extends SabResponse>(params: Record<string, string>, init?: RequestInit & { timeout?: number }): Promise<T> {
  const query = new URLSearchParams({ ...params, apikey: dysk().sabKey, output: "json" });
  const body = await requestJson<T>(`${dysk().url}/api?${query}`, "InfiniDysk (SABnzbd API)", init);
  if (body && body.status === false) throw new Error(`InfiniDysk: ${body.error || "refused"}`);
  return body;
}

const api = (route: string, init: RequestInit & { timeout?: number } = {}) =>
  request(`${dysk().url}/api/v1${route}`, "InfiniDysk", { ...init, headers: { "X-Api-Key": dysk().apiKey, ...(init.headers ?? {}) } });

// Hands an NZB to InfiniDysk. It records where every piece sits on Usenet; nothing downloads.
export async function addNzb(nzb: string, name: string): Promise<string> {
  const form = new FormData();
  form.append("name", new Blob([nzb], { type: "application/x-nzb" }), `${name}.nzb`);
  const body = await sab<SabResponse & { nzo_ids?: string[] }>(
    { mode: "addfile", cat: category(), nzbname: name },
    { method: "POST", body: form, timeout: 60_000 },
  );
  const id = body.nzo_ids?.[0];
  if (!id) throw new Error("InfiniDysk did not queue the NZB");
  return id;
}

export async function queueSlot(id: string): Promise<SabSlot | null> {
  const body = await sab<SabResponse & { queue?: { slots?: SabSlot[] } }>({ mode: "queue", limit: "1000" });
  return body.queue?.slots?.find((s) => s.nzo_id === id) ?? null;
}

// Every job in Lodestar's category, finished or still importing.
export async function categoryJobs(): Promise<{ queue: SabSlot[]; history: SabSlot[] }> {
  const [queue, history] = await Promise.all([
    sab<SabResponse & { queue?: { slots?: SabSlot[] } }>({ mode: "queue", category: category(), limit: "500" }),
    sab<SabResponse & { history?: { slots?: SabSlot[] } }>({ mode: "history", category: category(), limit: "500" }),
  ]);
  return {
    queue: (queue.queue?.slots ?? []).filter((s) => !s.category || s.category === category()),
    history: (history.history?.slots ?? []).filter((s) => !s.category || s.category === category()),
  };
}

export async function historySlot(id: string): Promise<SabSlot | null> {
  const body = await sab<SabResponse & { history?: { slots?: SabSlot[] } }>({ mode: "history", nzo_ids: id });
  return body.history?.slots?.find((s) => s.nzo_id === id) ?? null;
}

export async function removeFromQueue(id: string) {
  await sab({ mode: "queue", name: "delete", value: id, del_files: "1" });
}

export async function forgetHistory(id: string) {
  await sab({ mode: "history", name: "delete", value: id });
}

// SAB reports `<mount>/completed-symlinks/<category>/<job>`; the job's real files sit under
// `/content/<category>/<job>` in InfiniDysk's tree.
export function contentDir(slot: SabSlot): string | null {
  const storage = String(slot.storage ?? "");
  const at = storage.indexOf("/completed-symlinks/");
  return at < 0 ? null : `/content/${storage.slice(at + "/completed-symlinks/".length)}`;
}

// Where an InfiniDysk path can be read inside this container.
export const mountPath = (dyskPath: string) => path.join(dysk().mount, dyskPath);

export interface Entry { name: string; path: string; kind: string; item_id?: string; size?: number }

export async function listDir(dir: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (let offset = 0; ; ) {
    const q = new URLSearchParams({ path: dir, limit: "500", offset: String(offset) });
    const page = (await (await api(`/files?${q}`)).json()) as { entries?: Entry[]; total?: number };
    const got = page.entries ?? [];
    entries.push(...got);
    offset += got.length;
    if (!got.length || offset >= Number(page.total ?? 0)) return entries;
  }
}

export async function walk(dir: string, depth = 0): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const entry of await listDir(dir)) {
    if (entry.kind === "directory") {
      if (depth < 6) out.push(...(await walk(entry.path, depth + 1)));
    } else out.push(entry);
  }
  return out;
}

export async function removeItem(itemId: string, forgetHistoryToo = false) {
  await api(`/files/${itemId}${forgetHistoryToo ? "?forget_history=true" : ""}`, { method: "DELETE" });
}

// Removes a job's whole folder and its history entry.
export async function removeFolder(nzoId: string | null, dir: string) {
  const parent = dir.slice(0, dir.lastIndexOf("/"));
  const entry = (await listDir(parent)).find((e) => e.path === dir);
  if (entry?.item_id) await removeItem(entry.item_id, true);
  else if (nzoId) await forgetHistory(nzoId);
}

export async function version(): Promise<string> {
  const body = await sab<SabResponse & { version?: string }>({ mode: "version" });
  return body.version ?? "unknown";
}

// ---------- Compressed extras ----------
//
// InfiniDysk streams files straight out of RAR and 7z archives, which only works for files
// the archive stored as they are. Music releases often store the songs but compress the small
// text files that ride along (rip logs, cue sheets, playlists), and InfiniDysk then fails the
// whole import over one of them. Its "Blocked files" setting leaves files out of every import
// before that check, so Lodestar adds these to it. None of them is media, so blocking them
// changes nothing for anything else that uses InfiniDysk.
export const EXTRAS = ["*.log", "*.cue", "*.txt", "*.m3u", "*.m3u8", "*.accurip", "*.md5", "*.ffp", "*.sha1"];
// Other non-media files that may be blocked when one of them is what tripped the import.
const ALSO_BLOCKABLE = new Set(["jpg", "jpeg", "png", "gif", "bmp", "webp", "pdf", "htm", "html", "url", "db"]);

const PACKED = /^(.+?): compressed (?:RAR|7z) archives cannot be streamed/;
const blockable = (ext: string) => ALSO_BLOCKABLE.has(ext) || EXTRAS.includes(`*.${ext}`);

// Reads InfiniDysk's failure for a compressed file. `extra` is the pattern that would leave it
// out, when it is a file Lodestar can do without; null when it is a song or anything else.
export function compressedFile(failMessage: string | null | undefined): { name: string; extra: string | null } | null {
  const name = PACKED.exec(String(failMessage ?? ""))?.[1];
  if (!name) return null;
  const leaf = name.split(/[\\/]/).pop() ?? name;
  const ext = leaf.includes(".") ? leaf.split(".").pop()!.toLowerCase() : "";
  return { name: leaf, extra: ext && blockable(ext) ? `*.${ext}` : null };
}

interface SettingsView { revision: string; locked?: string[]; settings?: { queue?: { extra_blocklist?: string[] } } }

// Adds `patterns` to InfiniDysk's Blocked files. Returns the ones that weren't there before.
export async function blockFiles(patterns: string[]): Promise<string[]> {
  const view = (await (await api("/settings")).json()) as SettingsView;
  if (view.locked?.includes("queue.extra_blocklist")) throw new Error("its Blocked files are set by an environment variable");
  const have = view.settings?.queue?.extra_blocklist ?? [];
  const lower = new Set(have.map((p) => p.trim().toLowerCase()));
  const added = [...new Set(patterns)].filter((p) => !lower.has(p.toLowerCase()));
  if (!added.length) return [];
  await api("/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: view.revision, changes: { queue: { extra_blocklist: [...have, ...added] } } }),
  });
  return added;
}

// Runs a failed job again from the NZB InfiniDysk kept. Returns the new job's id.
export async function retry(nzoId: string): Promise<string> {
  const body = await sab<SabResponse & { nzo_id?: string | null; nzo_ids?: string[] }>({ mode: "retry", value: nzoId });
  const id = body.nzo_id ?? body.nzo_ids?.[0];
  if (!id) throw new Error("InfiniDysk did not queue the retry");
  return id;
}

// Jobs that are already a retry of this kind, so the same failure can't go round in a loop,
// and the failed jobs they replaced, which aren't strangers in the category.
const retried = new Set<string>();
const replaced = new Set<string>();
export const wasReplaced = (nzoId: string) => replaced.has(nzoId);

// After a failure over a compressed extra: makes sure it (and the usual extras) are blocked
// and runs the job again. `queued` records the new job's id before anything else can look.
// Returns the new job, or null when it isn't that failure, the file is one Lodestar can't do
// without, or this job was itself such a retry.
export async function retryWithoutExtras(
  nzoId: string, failMessage: string | null | undefined, queued: (id: string) => void,
): Promise<{ id: string; file: string; added: string[] } | null> {
  const packed = compressedFile(failMessage);
  if (!packed?.extra || retried.has(nzoId)) return null;
  const added = await blockFiles([...EXTRAS, packed.extra]);
  const id = await requeue(nzoId, (next) => { retried.add(next); queued(next); });
  return { id, file: packed.name, added };
}

async function requeue(nzoId: string, queued: (id: string) => void): Promise<string> {
  const id = await retry(nzoId);
  replaced.add(nzoId);
  queued(id);
  // The failed job stays in history beside its retry; it isn't wanted there.
  await forgetHistory(nzoId).catch(() => {});
  return id;
}

// Another go because you asked for one, whatever it failed over.
export async function retryAsked(nzoId: string, failMessage: string | null | undefined, queued: (id: string) => void): Promise<string> {
  retried.delete(nzoId);
  return (await retryWithoutExtras(nzoId, failMessage, queued))?.id ?? requeue(nzoId, queued);
}

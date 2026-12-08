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

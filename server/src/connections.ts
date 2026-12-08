// The two services Lodestar works with: InfiniDysk (holds and streams the music) and Prowlarr
// (searches your indexers). Set them up in the browser on first run, or change them later in
// Settings; values saved there win over the stack's .env, which stays as a fallback.
// Keys never go back to the browser: it sees only whether one is saved and its last four letters.
import { stat } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.ts";
import { get, run } from "./db.ts";

export interface DyskConnection { url: string; apiKey: string; sabKey: string; category: string; mount: string }
export interface ProwlarrConnection { url: string; key: string }
export interface Connections { infinidysk: DyskConnection; prowlarr: ProwlarrConnection }
type Kind = keyof Connections;

export const cleanUrl = (value: string) => value.trim().replace(/\/+$/, "");

let cached: Connections | null = null;

function saved(): Partial<{ infinidysk: Partial<DyskConnection>; prowlarr: Partial<ProwlarrConnection> }> {
  const raw = get<{ value: string }>("SELECT value FROM settings WHERE key = 'connections'")?.value;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

// What Lodestar uses now: saved settings first, then the .env file, then the defaults.
export function connections(): Connections {
  if (cached) return cached;
  const s = saved();
  const pick = (a: string | undefined, b: string) => (a?.trim() ? a.trim() : b);
  cached = {
    infinidysk: {
      url: cleanUrl(pick(s.infinidysk?.url, config.infinidysk.url)),
      apiKey: pick(s.infinidysk?.apiKey, config.infinidysk.apiKey),
      sabKey: pick(s.infinidysk?.sabKey, config.infinidysk.sabKey),
      category: pick(s.infinidysk?.category, config.infinidysk.category),
      mount: cleanUrl(pick(s.infinidysk?.mount, config.infinidysk.mount)) || "/",
    },
    prowlarr: {
      url: cleanUrl(pick(s.prowlarr?.url, config.prowlarr.url)),
      key: pick(s.prowlarr?.key, config.prowlarr.key),
    },
  };
  return cached;
}

export const dysk = () => connections().infinidysk;
export const prowlarr = () => connections().prowlarr;

// Ready means every key is there; whether it works is what the test is for.
export function ready(): Record<Kind, boolean> {
  const c = connections();
  return {
    infinidysk: Boolean(c.infinidysk.url && c.infinidysk.apiKey && c.infinidysk.sabKey),
    prowlarr: Boolean(c.prowlarr.url && c.prowlarr.key),
  };
}

export function save<K extends Kind>(kind: K, value: Connections[K]) {
  const all = saved();
  all[kind] = value as never;
  run(`INSERT INTO settings (key, value) VALUES ('connections', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, JSON.stringify(all));
  cached = null;
}

// Fills a key left blank in a form with the one already saved, so you needn't type it again.
export function withSavedKeys<K extends Kind>(kind: K, given: Partial<Connections[K]>): Connections[K] {
  const current = connections()[kind] as unknown as Record<string, string>;
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(current)) {
    const typed = String((given as Record<string, unknown>)[field] ?? "").trim();
    out[field] = typed || value;
  }
  if (out.url) out.url = cleanUrl(out.url);
  if (out.mount) out.mount = cleanUrl(out.mount) || "/";
  return out as unknown as Connections[K];
}

const hint = (key: string) => (key ? { saved: true, ends: key.slice(-4) } : { saved: false, ends: null });

// What the browser may see.
export function publicView() {
  const c = connections();
  return {
    infinidysk: { url: c.infinidysk.url, category: c.infinidysk.category, mount: c.infinidysk.mount, apiKey: hint(c.infinidysk.apiKey), sabKey: hint(c.infinidysk.sabKey) },
    prowlarr: { url: c.prowlarr.url, key: hint(c.prowlarr.key) },
    ready: ready(),
  };
}

// ---- Testing a connection before it's saved ----

export interface TestResult { ok: boolean; field?: string; problem?: string; detail?: string; warning?: string }

const fail = (field: string, problem: string): TestResult => ({ ok: false, field, problem });

async function call(url: string, init: RequestInit = {}): Promise<Response | "unreachable" | "bad-url"> {
  try { new URL(url); } catch { return "bad-url"; }
  try { return await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000) }); }
  catch { return "unreachable"; }
}

const json = async <T>(r: Response): Promise<T | null> => { try { return (await r.json()) as T; } catch { return null; } };

export async function testDysk(c: DyskConnection): Promise<TestResult> {
  if (!c.url) return fail("url", "Enter InfiniDysk's address");
  if (!c.sabKey) return fail("sabKey", "Enter the download client key");
  if (!c.apiKey) return fail("apiKey", "Enter the API key");
  if (!/^[A-Za-z0-9-]+$/.test(c.category)) return fail("category", "Use only letters, numbers and dashes");

  // 1. The download client (SABnzbd) side, which Lodestar hands releases to.
  const q = new URLSearchParams({ mode: "version", output: "json", apikey: c.sabKey });
  const v = await call(`${c.url}/api?${q}`);
  if (v === "bad-url") return fail("url", "That doesn't look like a web address. It should start with http:// or https://");
  if (v === "unreachable") return fail("url", "Couldn't reach InfiniDysk at that address. Check it's running and that Lodestar can see it on the network.");
  const version = v.ok ? (await json<{ version?: string }>(v))?.version : undefined;
  if (!version) return fail("url", "Something answered at that address, but it isn't InfiniDysk.");
  // `version` needs no key in SABnzbd, so check the key with a call that does.
  const k = await call(`${c.url}/api?${new URLSearchParams({ mode: "queue", limit: "1", output: "json", apikey: c.sabKey })}`);
  const kBody = typeof k === "string" ? null : await json<{ status?: boolean; error?: string }>(k);
  if (typeof k === "string" || !k.ok || kBody?.status === false) return fail("sabKey", "InfiniDysk didn't accept that download client key.");

  // 2. Its own API, which Lodestar uses to find and tidy files.
  const f = await call(`${c.url}/api/v1/files?${new URLSearchParams({ path: "/content", limit: "1" })}`, { headers: { "X-Api-Key": c.apiKey } });
  if (typeof f === "string" || f.status === 401 || f.status === 403) return fail("apiKey", "InfiniDysk didn't accept that API key.");
  if (!f.ok) return fail("apiKey", `InfiniDysk's API answered ${f.status}. Check the API key.`);

  // 3. The folder where InfiniDysk's files appear inside Lodestar's container.
  if (!path.isAbsolute(c.mount)) return fail("mount", "Use a full path, like /mnt/infinidysk");
  const content = await stat(path.join(c.mount, "content")).catch(() => null);
  if (!content?.isDirectory()) {
    return fail("mount", `Lodestar can't see InfiniDysk's files at ${c.mount}. Mount InfiniDysk's folder into Lodestar's container (the one with a content folder inside), then try again.`);
  }
  return { ok: true, detail: `Connected to InfiniDysk ${version}` };
}

interface Indexer { enable?: boolean; name?: string; protocol?: string; capabilities?: { categories?: Array<{ id: number; subCategories?: Array<{ id: number }> }> } }

export async function testProwlarr(c: ProwlarrConnection): Promise<TestResult> {
  if (!c.url) return fail("url", "Enter Prowlarr's address");
  if (!c.key) return fail("key", "Enter Prowlarr's API key");
  const s = await call(`${c.url}/api/v1/system/status`, { headers: { "X-Api-Key": c.key } });
  if (s === "bad-url") return fail("url", "That doesn't look like a web address. It should start with http:// or https://");
  if (s === "unreachable") return fail("url", "Couldn't reach Prowlarr at that address. Check it's running and that Lodestar can see it on the network.");
  if (s.status === 401) return fail("key", "Prowlarr didn't accept that API key.");
  const status = s.ok ? await json<{ appName?: string; version?: string }>(s) : null;
  if (!status?.version || (status.appName && status.appName !== "Prowlarr")) return fail("url", "Something answered at that address, but it isn't Prowlarr.");

  const i = await call(`${c.url}/api/v1/indexer`, { headers: { "X-Api-Key": c.key } });
  const indexers = (typeof i === "string" || !i.ok ? [] : (await json<Indexer[]>(i)) ?? []).filter((x) => x.enable !== false && x.protocol !== "torrent");
  const music = indexers.filter((x) => x.capabilities?.categories?.some((cat) => cat.id === 3000 || cat.subCategories?.some((s) => Math.floor(s.id / 1000) === 3)));
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return {
    ok: true,
    detail: `Connected to Prowlarr ${status.version} · ${plural(indexers.length, "indexer")}${indexers.length ? `, ${music.length} with music` : ""}`,
    warning: !indexers.length ? "Prowlarr has no indexers Lodestar can use turned on yet, so Lodestar won't find anything until you add one."
      : !music.length ? "None of Prowlarr's indexers list a music category, so searches may come back empty." : undefined,
  };
}

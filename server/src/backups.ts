// Backups of Lodestar's database: your stars, listening history, settings and account. One is
// made every night, plus whenever you ask, and each is unpacked and checked before it counts.
//
// Restoring never touches the open database. The backup is checked and put beside it as
// restore.sqlite, Lodestar stops, and db.ts swaps it in on the next start, before anything
// has read the old one. Docker starts it again by itself.
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { createGunzip, createGzip } from "node:zlib";
import { config } from "./config.ts";
import { all, db, get, now, PENDING_RESTORE, run, transaction } from "./db.ts";
import * as dysk from "./infinidysk.ts";
import { ready } from "./connections.ts";
import { log, message } from "./log.ts";

export class BackupError extends Error {
  status: 400 | 404 | 409 | 413;
  constructor(text: string, status: 400 | 404 | 409 | 413 = 400) { super(text); this.status = status; }
}

export type BackupKind = "nightly" | "manual" | "before-restore" | "uploaded";
export interface Summary { stars: number; listens: number }
export interface Backup extends Summary { name: string; kind: BackupKind; at: number; size: number }

const NIGHTLY = { hour: 3, minute: 30 };          // the server's own time (TZ)
const NIGHTS = 14;                                // every night for two weeks,
const MONTHS = 12;                                // then the last one of each month for a year
const KEEP: Record<Exclude<BackupKind, "nightly">, number> = { manual: 10, "before-restore": 5, uploaded: 3 };
const RETRY_MS = 60 * 60_000;
const MAX_UPLOAD = 500 * 1024 * 1024;
const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;

const dir = config.backupDir;
const NAME = /^lodestar-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(nightly|manual|before-restore|uploaded)\.sqlite\.gz$/;

function parse(name: string): { kind: BackupKind; at: number } | null {
  const m = NAME.exec(name);
  if (!m) return null;
  return { kind: m[7] as BackupKind, at: Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) };
}
const nameFor = (kind: BackupKind, at: number) =>
  `lodestar-${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z-${kind}.sqlite.gz`;

// One backup, upload or restore at a time.
let busy = false;
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw new BackupError("Lodestar is already working on a backup. Try again in a moment.", 409);
  busy = true;
  try { return await work(); } finally { busy = false; }
}

// A scratch file in the backups folder, gone afterwards whatever happens.
async function scratch<T>(work: (file: string) => Promise<T>): Promise<T> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `.working-${randomBytes(6).toString("hex")}`);
  try { return await work(file); }
  finally { for (const end of ["", "-wal", "-shm", "-journal"]) await rm(file + end, { force: true }); }
}

async function sync(file: string) {
  const handle = await open(file, "r+");
  try { await handle.sync(); } finally { await handle.close(); }
}

const limit = (most: number) => {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > most) done(new BackupError("That file is too big to be a Lodestar backup", 413)); else done(null, chunk);
    },
  });
};

async function unpack(from: string, to: string) {
  try {
    await pipeline(createReadStream(from), createGunzip(), limit(MAX_UNPACKED), createWriteStream(to, { mode: 0o600 }));
  } catch (error) {
    if (error instanceof BackupError || /ENOSPC|EACCES/.test(message(error))) throw error;
    throw new BackupError("That backup is damaged and can't be opened");
  }
}

// Opens an unpacked backup and makes sure it's a whole, sound Lodestar database.
function inspect(file: string): Summary {
  let copy: DatabaseSync | null = null;
  try {
    copy = new DatabaseSync(file);
    copy.exec("PRAGMA trusted_schema = OFF");
    const parts = copy.prepare("SELECT type, name FROM sqlite_master").all() as Array<{ type: string; name: string }>;
    const tables = new Set(parts.filter((p) => p.type === "table").map((p) => p.name));
    if (["users", "settings", "albums", "tracks", "stars", "listens"].some((t) => !tables.has(t))) throw new BackupError("That isn't a Lodestar backup");
    // Lodestar's database has no triggers or views, so a file with some didn't come from here.
    if (parts.some((p) => p.type === "trigger" || p.type === "view")) throw new BackupError("That isn't a Lodestar backup");
    const sound = copy.prepare("PRAGMA integrity_check(1)").get() as { integrity_check: string };
    if (sound.integrity_check !== "ok") throw new BackupError("That backup is damaged and can't be used");
    const count = (sql: string) => (copy!.prepare(sql).get() as { n: number }).n;
    if (!count("SELECT COUNT(*) AS n FROM users")) throw new BackupError("That backup has no account in it, so you couldn't sign in");
    return { stars: count(STARS), listens: count(LISTENS) };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("That isn't a Lodestar backup, or it's damaged");
  } finally {
    copy?.close();
  }
}
const STARS = "SELECT COUNT(*) AS n FROM stars WHERE removed_at IS NULL";
const LISTENS = "SELECT COUNT(*) AS n FROM listens";

// ---------- What's in each one ----------
//
// Counting means unpacking, so the answers are kept in index.json. It's only a shortcut: a
// backup it doesn't know (copied in by hand, say) is opened and added.
const indexFile = path.join(dir, "index.json");

async function readIndex(): Promise<Record<string, Summary>> {
  try { return JSON.parse(await readFile(indexFile, "utf8")) as Record<string, Summary>; } catch { return {}; }
}
async function remember(name: string, summary: Summary) {
  const index = await readIndex();
  index[name] = summary;
  const here = new Set(await readdir(dir));
  for (const known of Object.keys(index)) if (!here.has(known)) delete index[known];
  await writeFile(indexFile, JSON.stringify(index), { mode: 0o600 });
}

async function files(): Promise<Array<{ name: string; kind: BackupKind; at: number }>> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.flatMap((name) => { const p = parse(name); return p ? [{ name, ...p }] : []; }).sort((a, b) => b.at - a.at);
}

export async function listBackups(): Promise<Backup[]> {
  const index = await readIndex();
  const list: Backup[] = [];
  for (const file of await files()) {
    const size = await stat(path.join(dir, file.name)).then((s) => s.size, () => null);
    if (size === null) continue;
    let summary = index[file.name];
    if (!summary) {
      try {
        summary = await scratch(async (copy) => { await unpack(path.join(dir, file.name), copy); return inspect(copy); });
        await remember(file.name, summary);
      } catch (error) {
        log.warn(`Backup ${file.name}: ${message(error)}`);
        continue;
      }
    }
    list.push({ ...file, size, stars: summary.stars, listens: summary.listens });
  }
  return list;
}

// ---------- Making one ----------

async function make(kind: BackupKind): Promise<Backup> {
  return scratch((copy) => scratch((packed) => scratch(async (check) => {
    // A complete copy in one step; the counts are taken in the same breath, so they must agree.
    const at = now();
    const live: Summary = { stars: get<{ n: number }>(STARS)!.n, listens: get<{ n: number }>(LISTENS)!.n };
    db.prepare("VACUUM INTO ?").run(copy);
    await chmod(copy, 0o600);
    // Sign-ins stay out: restoring keeps whoever is signed in then, and never brings back a
    // device you've since signed out.
    const made = new DatabaseSync(copy);
    try { made.exec("PRAGMA secure_delete = ON; DELETE FROM sessions;"); } finally { made.close(); }
    await pipeline(createReadStream(copy), createGzip({ level: 9 }), createWriteStream(packed, { mode: 0o600 }));
    // The proof: unpack the finished file and look inside.
    await unpack(packed, check);
    const summary = inspect(check);
    if (summary.stars !== live.stars || summary.listens !== live.listens) throw new Error("The backup didn't match the database");
    return keep(packed, kind, at, summary);
  })));
}

// Gives a finished file its real name, then clears out the ones that are past keeping.
async function keep(file: string, kind: BackupKind, at: number, summary: Summary): Promise<Backup> {
  await sync(file);
  const taken = new Set((await files()).map((f) => f.name));
  while (taken.has(nameFor(kind, at))) at += 1000;
  const name = nameFor(kind, at);
  await rename(file, path.join(dir, name));
  for (const old of expired(await files())) await rm(path.join(dir, old), { force: true });
  await remember(name, summary);
  const size = (await stat(path.join(dir, name))).size;
  log.info(`Backup made (${kind}): ${name}, ${summary.stars} stars, ${summary.listens} listens, ${(size / 1e6).toFixed(1)} MB`);
  return { name, kind, at: parse(name)!.at, size, ...summary };
}

// Which backups to let go of, given them all.
export function expired(list: Array<{ name: string; kind: BackupKind; at: number }>): string[] {
  const newest = [...list].sort((a, b) => b.at - a.at);
  const nightly = newest.filter((b) => b.kind === "nightly");
  const kept = new Set(nightly.slice(0, NIGHTS).map((b) => b.name));
  const months = new Map<string, string>();
  for (const b of nightly) {
    const month = new Date(b.at).toISOString().slice(0, 7);
    if (!months.has(month)) months.set(month, b.name);
  }
  for (const name of [...months.values()].slice(0, MONTHS)) kept.add(name);
  for (const kind of Object.keys(KEEP) as Array<keyof typeof KEEP>)
    for (const b of newest.filter((x) => x.kind === kind).slice(0, KEEP[kind])) kept.add(b.name);
  return newest.filter((b) => !kept.has(b.name)).map((b) => b.name);
}

export const backUpNow = () => alone(async () => {
  const made = await make("manual");
  problem = null;
  return made;
});

// ---------- Every night ----------

let problem: { at: number; text: string } | null = null;

// The latest 3:30 that has been, and the next one.
export function slots(at: number): { last: number; next: number } {
  const slot = new Date(at);
  slot.setHours(NIGHTLY.hour, NIGHTLY.minute, 0, 0);
  if (slot.getTime() > at) slot.setDate(slot.getDate() - 1);
  const next = new Date(slot);
  next.setDate(next.getDate() + 1);
  return { last: slot.getTime(), next: next.getTime() };
}

export async function nightly() {
  // Nothing worth keeping until there's an account.
  if (busy || !get("SELECT 1 FROM users")) return;
  if (problem && now() - problem.at < RETRY_MS) return;
  const newest = (await files()).find((b) => b.kind === "nightly");
  if (newest && newest.at >= slots(now()).last) return;
  try {
    await alone(() => make("nightly"));
    problem = null;
  } catch (error) {
    problem = { at: now(), text: /ENOSPC|disk is full/i.test(message(error)) ? "The disk is full" : message(error) };
    log.error(`Nightly backup failed, trying again in an hour: ${message(error)}`);
  }
}

// Looks every ten minutes rather than once a night, so a night the server was off is caught up.
export function startBackups() {
  const look = () => void nightly().catch((e) => log.error(`Nightly backup: ${message(e)}`));
  setTimeout(look, 60_000);
  setInterval(look, 10 * 60_000);
}

export async function backupsView() {
  const items = await listBackups();
  // Copies on the same disk don't help if that disk dies, so Settings says which it is.
  const devices = await Promise.all([dir, config.dataDir].map((d) => stat(d).then((s) => s.dev, () => null)));
  return { items, next: slots(now()).next, problem, sameDisk: devices[0] === null || devices[0] === devices[1] };
}

// ---------- Taking one away, and bringing one in ----------

async function find(name: string): Promise<string> {
  const file = path.join(dir, name);
  if (!parse(name) || !(await stat(file).catch(() => null))) throw new BackupError("That backup isn't there any more", 404);
  return file;
}

export async function download(name: string): Promise<{ stream: ReadableStream; size: number }> {
  const file = await find(name);
  return { size: (await stat(file)).size, stream: Readable.toWeb(createReadStream(file)) as ReadableStream };
}

// A backup you downloaded before (or a plain copy of the database), added to the list.
export const upload = (body: ReadableStream<Uint8Array> | null) => alone(async () => {
  if (!body) throw new BackupError("Choose a backup file first");
  return scratch((given) => scratch((plain) => scratch(async (packed) => {
    await pipeline(Readable.fromWeb(body as never), limit(MAX_UPLOAD), createWriteStream(given, { mode: 0o600 }));
    const handle = await open(given, "r");
    const start = Buffer.alloc(2);
    try { await handle.read(start, 0, 2, 0); } finally { await handle.close(); }
    if (start[0] === 0x1f && start[1] === 0x8b) await unpack(given, plain); else await rename(given, plain);
    const summary = inspect(plain);
    await pipeline(createReadStream(plain), createGzip({ level: 9 }), createWriteStream(packed, { mode: 0o600 }));
    return keep(packed, "uploaded", now(), summary);
  })));
});

// ---------- Restoring ----------

// Gets a backup ready to take over at the next start. The caller then restarts Lodestar.
export const restore = (name: string) => alone(async () => {
  const file = await find(name);
  return scratch(async (copy) => {
    await unpack(file, copy);
    const summary = inspect(copy);
    // What you have now is kept first, so a restore can itself be undone. If it's too broken to
    // copy, that's the day you need a restore most: go on, as db.ts sets the old file aside anyway.
    const undo = await make("before-restore").then((b) => b.name, (error) => {
      log.warn(`Couldn't back up the database before restoring: ${message(error)}`);
      return null;
    });
    keepSignIns(copy);
    await sync(copy);
    await rename(copy, PENDING_RESTORE);
    log.info(`Restoring ${name}: ${summary.stars} stars, ${summary.listens} listens. ${undo ? `Undo with ${undo}` : "The old database is kept as before-restore.sqlite"}`);
    return { ...summary, undo };
  });
});

// Whoever is signed in now stays signed in, as long as the backup has the same account.
function keepSignIns(file: string) {
  const copy = new DatabaseSync(file);
  try {
    const table = get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sessions'")!.sql;
    copy.exec(`DROP TABLE IF EXISTS sessions; ${table};`);
    const there = new Map((copy.prepare("SELECT id, username FROM users").all() as Array<{ id: number; username: string }>).map((u) => [u.id, u.username.toLowerCase()]));
    const add = copy.prepare("INSERT INTO sessions (id_hash, user_id, created_at, last_seen, device) VALUES (?, ?, ?, ?, ?)");
    for (const s of all<{ id_hash: string; user_id: number; created_at: number; last_seen: number; device: string | null; username: string }>(
      "SELECT s.*, u.username FROM sessions s JOIN users u ON u.id = s.user_id"))
      if (there.get(s.user_id) === s.username.toLowerCase()) add.run(s.id_hash, s.user_id, s.created_at, s.last_seen, s.device);
  } finally {
    copy.close();
  }
}

// After a restore, the database can name files that have since left InfiniDysk (a copy you
// swapped, or a new InfiniDysk altogether). Those songs go back to being looked for instead of
// failing when you press play. Returns false when InfiniDysk couldn't say, to try again later.
export async function recheckFiles(): Promise<boolean> {
  if (!get("SELECT 1 FROM settings WHERE key = 'restored'")) return true;
  if (!ready().infinidysk) return false;
  const here = new Set<string>();
  try {
    // Only folders the database points into, and only believed when their parent can be listed.
    const roots = new Set(all<{ dysk_path: string }>("SELECT dysk_path FROM files").map((f) => f.dysk_path.split("/").slice(0, 3).join("/")));
    const content = new Set((await dysk.listDir("/content")).map((e) => e.path));
    for (const root of roots) if (content.has(root)) for (const entry of await dysk.walk(root)) here.add(entry.path);
  } catch (error) {
    log.warn(`Checking songs after the restore: ${message(error)}; trying again shortly`);
    return false;
  }
  const gone = all<{ track_id: string; dysk_path: string; grab_id: number | null; album_id: string }>(
    "SELECT f.track_id, f.dysk_path, f.grab_id, t.album_id FROM files f JOIN tracks t ON t.id = f.track_id").filter((f) => !here.has(f.dysk_path));
  transaction(() => {
    for (const file of gone) {
      run("DELETE FROM files WHERE track_id = ?", file.track_id);
      run("UPDATE album_search SET next_try_at = NULL, note = NULL WHERE album_id = ?", file.album_id);
    }
    // A copy with nothing left may be fetched again, so it mustn't count as already tried.
    for (const id of new Set(gone.map((f) => f.grab_id)))
      if (id !== null) run("UPDATE grabs SET status = 'replaced', updated_at = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM files WHERE grab_id = ?)", now(), id, id);
    run("DELETE FROM settings WHERE key = 'restored'");
  });
  log.info(gone.length ? `After the restore, ${gone.length} song(s) are no longer in InfiniDysk; finding them again` : "After the restore, every song is still in InfiniDysk");
  return true;
}

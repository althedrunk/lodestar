// Makes, damages and restores real backups, starting Lodestar's database afresh the way a
// restart does. Run with `npm test`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const data = mkdtempSync(path.join(os.tmpdir(), "lodestar-test-"));
process.env.DATA_DIR = data;
delete process.env.BACKUP_DIR;
after(() => rmSync(data, { recursive: true, force: true }));

const { db, run, get } = await import("../src/db.ts");
const backups = await import("../src/backups.ts");

run("INSERT INTO users (username, name, password_hash, created_at) VALUES ('sam', 'Sam', 'x', 1)");
run("INSERT INTO sessions (id_hash, user_id, created_at, last_seen, device) VALUES ('old-tv', 1, 1, 1, 'Old TV')");
run("INSERT INTO albums (id, artist_name, title, fetched_at) VALUES ('dz:1', 'Artist', 'Album', 1)");
const song = (n: number) => {
  run("INSERT INTO tracks (id, album_id, artist_name, title, number) VALUES (?, 'dz:1', 'Artist', ?, ?)", `dz:${n}`, `Song ${n}`, n);
  run("INSERT INTO stars (track_id, starred_at) VALUES (?, 1)", `dz:${n}`);
  run("INSERT INTO listens (played_at, artist, title, match_key, source) VALUES (?, 'Artist', ?, ?, 'spotify')", n, `Song ${n}`, `artist|song ${n}`);
};
for (let n = 1; n <= 5; n++) song(n);

// Starts the database in a new process, as a restart would, and asks it one thing.
const restarted = (sql: string) => JSON.parse(execFileSync(process.execPath,
  ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e",
    `const { all } = await import(${JSON.stringify(new URL("../src/db.ts", import.meta.url).href)}); console.log(JSON.stringify(all(${JSON.stringify(sql)})));`],
  { env: process.env, encoding: "utf8" })) as Array<Record<string, unknown>>;

let first: Awaited<ReturnType<typeof backups.backUpNow>>;

test("a backup says what it holds and leaves sign-ins out", async () => {
  first = await backups.backUpNow();
  assert.deepEqual([first.stars, first.listens, first.kind], [5, 5, "manual"]);
  const { items } = await backups.backupsView();
  assert.deepEqual(items, [first]);
});

test("one that was damaged, or isn't Lodestar's, is refused and changes nothing", async () => {
  const bytes = readFileSync(path.join(data, "backups", first.name));
  const body = (b: Uint8Array) => new Blob([b as never]).stream() as ReadableStream<Uint8Array>;
  await assert.rejects(backups.upload(body(bytes.subarray(0, bytes.length / 2))), /damaged/);
  await assert.rejects(backups.upload(body(Buffer.from("not a database at all, just some words"))), /isn't a Lodestar backup/);
  await assert.rejects(backups.restore("../lodestar.sqlite"), /isn't there/);
  writeFileSync(path.join(data, "backups", "lodestar-20200101T000000Z-manual.sqlite.gz"), bytes.subarray(0, 200));
  await assert.rejects(backups.restore("lodestar-20200101T000000Z-manual.sqlite.gz"), /damaged/);
  assert.equal(existsSync(path.join(data, "restore.sqlite")), false);
  assert.equal((await backups.upload(body(bytes))).stars, 5);
});

test("the nightly one is made once a night, and a missed night is caught up", async () => {
  const nights = async () => (await backups.listBackups()).filter((b) => b.kind === "nightly");
  await backups.nightly();
  await backups.nightly();
  const [made, ...others] = await nights();
  assert.ok(made);
  assert.equal(others.length, 0);
  // As if that one was from two nights ago.
  const old = new Date(made.at - 48 * 3600_000).toISOString().slice(0, 19).replace(/[-:]/g, "");
  renameSync(path.join(data, "backups", made.name), path.join(data, "backups", `lodestar-${old}Z-nightly.sqlite.gz`));
  await backups.nightly();
  assert.equal((await nights()).length, 2);
});

test("restoring brings back what was lost, keeps today's sign-ins, and can be undone", async () => {
  run("DELETE FROM sessions");
  run("INSERT INTO sessions (id_hash, user_id, created_at, last_seen, device) VALUES ('new-phone', 1, 2, 2, NULL)");
  run("DELETE FROM stars");
  run("DELETE FROM listens WHERE played_at > 2");
  song(6);
  const { undo } = await backups.restore(first.name);
  assert.ok(undo);
  assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM stars")!.n, 1, "the open database is left alone until the restart");
  db.close();

  assert.deepEqual(restarted("SELECT (SELECT COUNT(*) FROM stars) AS stars, (SELECT COUNT(*) FROM listens) AS listens"), [{ stars: 5, listens: 5 }]);
  assert.deepEqual(restarted("SELECT id_hash FROM sessions"), [{ id_hash: "new-phone" }]);
  assert.deepEqual(restarted("SELECT value FROM settings WHERE key = 'restored'"), [{ value: "1" }]);
  assert.equal(existsSync(path.join(data, "restore.sqlite")), false);

  // And back again, by hand this time: unpacked beside the database before a start.
  const { gunzipSync } = await import("node:zlib");
  writeFileSync(path.join(data, "restore.sqlite"), gunzipSync(readFileSync(path.join(data, "backups", undo))));
  assert.deepEqual(restarted("SELECT track_id FROM stars"), [{ track_id: "dz:6" }]);
});

test("keeps two weeks of nights, then one a month for a year", () => {
  const day = 24 * 3600_000;
  const nights = Array.from({ length: 500 }, (_, i) => ({ name: `n${i}`, kind: "nightly" as const, at: Date.UTC(2026, 11, 22, 3, 30) - i * day }));
  const gone = new Set(backups.expired(nights));
  const kept = nights.filter((n) => !gone.has(n.name));
  assert.deepEqual(kept.slice(0, 14).map((n) => n.name), nights.slice(0, 14).map((n) => n.name));
  assert.equal(new Set(kept.map((n) => new Date(n.at).toISOString().slice(0, 7))).size, 12);
  assert.equal(kept.length, 14 + 11);
});

test("the night's slot is the last half past three, before and after it", () => {
  const at = (h: number, m: number) => new Date(2026, 11, 22, h, m).getTime();
  assert.equal(backups.slots(at(3, 29)).last, new Date(2026, 11, 21, 3, 30).getTime());
  assert.equal(backups.slots(at(3, 30)).last, at(3, 30));
  assert.equal(backups.slots(at(12, 0)).next, new Date(2026, 11, 23, 3, 30).getTime());
});

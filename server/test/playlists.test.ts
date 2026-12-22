// Makes, changes, deletes and brings back playlists through the API, the way the website and
// the apps do. Run with `npm test`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const data = mkdtempSync(path.join(os.tmpdir(), "lodestar-test-"));
process.env.DATA_DIR = data;
process.env.LODESTAR_TOKEN = "test-token-for-playlists";
after(() => rmSync(data, { recursive: true, force: true }));

const { run } = await import("../src/db.ts");
const { app } = await import("../src/api.ts");

run("INSERT INTO albums (id, artist_name, title, fetched_at) VALUES ('dz:1', 'Artist', 'Album', 1)");
for (let n = 1; n <= 6; n++) {
  run("INSERT INTO tracks (id, album_id, artist_name, title, number) VALUES (?, 'dz:1', 'Artist', ?, ?)", `dz:${n}`, `Song ${n}`, n);
  if (n <= 5) run("INSERT INTO stars (track_id, starred_at) VALUES (?, ?)", `dz:${n}`, n);
}

type Reply = { status: number; body: { id: number; name: string; trackIds: string[]; added: number; error: string; removedAt: number; playlists: Array<{ id: number; name: string; trackIds: string[] }> } };
async function call(method: string, route: string, body?: unknown): Promise<Reply> {
  const r = await app.request(route, {
    method, headers: { Authorization: "Bearer test-token-for-playlists", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() as Reply["body"] };
}
const songs = async (id: number) => (await call("GET", "/api/playlists")).body.playlists.find((p) => p.id === id)?.trackIds;

let id = 0;

test("needs a sign-in", async () => {
  assert.equal((await app.request("/api/playlists")).status, 401);
});

test("a new playlist takes starred songs only, once each", async () => {
  const made = await call("POST", "/api/playlists", { name: "  Sunday   morning ", trackIds: ["dz:3", "dz:1", "dz:3", "dz:6", "dz:99", 7] });
  assert.equal(made.status, 200);
  assert.equal(made.body.name, "Sunday morning");
  assert.deepEqual(made.body.trackIds, ["dz:3", "dz:1"]);
  id = made.body.id;
  assert.equal((await call("POST", "/api/playlists", { name: " " })).status, 400);
  assert.equal((await call("POST", "/api/playlists", { name: "x".repeat(81) })).status, 400);
  assert.equal((await call("GET", "/api/playlists")).body.playlists.length, 1);
});

test("songs go on the end, and ones already there stay put", async () => {
  const r = await call("POST", `/api/playlists/${id}/songs`, { trackIds: ["dz:1", "dz:2", "dz:4"] });
  assert.equal(r.body.added, 2);
  assert.deepEqual(r.body.trackIds, ["dz:3", "dz:1", "dz:2", "dz:4"]);
});

test("taking a song out, and putting it back in its place", async () => {
  assert.deepEqual((await call("DELETE", `/api/playlists/${id}/songs/dz:1`)).body.trackIds, ["dz:3", "dz:2", "dz:4"]);
  assert.deepEqual((await call("POST", `/api/playlists/${id}/songs`, { trackIds: ["dz:1"], at: 1 })).body.trackIds, ["dz:3", "dz:1", "dz:2", "dz:4"]);
});

test("a new order keeps songs it didn't know about", async () => {
  const r = await call("PATCH", `/api/playlists/${id}`, { trackIds: ["dz:4", "dz:3", "dz:5"] });
  assert.deepEqual(r.body.trackIds, ["dz:4", "dz:3", "dz:1", "dz:2"]);
});

test("unstarring hides a song everywhere; undo puts it back in its place", async () => {
  const { removedAt } = (await call("DELETE", "/api/tracks/dz:3/star")).body;
  assert.deepEqual(await songs(id), ["dz:4", "dz:1", "dz:2"]);
  // Counting only what shows: before the second song you can see.
  assert.deepEqual((await call("POST", `/api/playlists/${id}/songs`, { trackIds: ["dz:5"], at: 1 })).body.trackIds, ["dz:4", "dz:5", "dz:1", "dz:2"]);
  assert.equal((await call("POST", `/api/playlists/${id}/songs`, { trackIds: ["dz:3"] })).body.added, 0);
  await call("POST", "/api/stars/restore", { trackIds: ["dz:3"], removedAt });
  assert.deepEqual(await songs(id), ["dz:4", "dz:3", "dz:5", "dz:1", "dz:2"]);
});

test("renaming, deleting and bringing back", async () => {
  assert.equal((await call("PATCH", `/api/playlists/${id}`, { name: "Sunday" })).body.name, "Sunday");
  assert.equal((await call("DELETE", `/api/playlists/${id}`)).status, 200);
  assert.equal(await songs(id), undefined);
  assert.equal((await call("PATCH", `/api/playlists/${id}`, { name: "Gone" })).status, 404);
  const back = await call("POST", `/api/playlists/${id}/restore`);
  assert.deepEqual([back.body.name, back.body.trackIds.length], ["Sunday", 5]);
  assert.equal((await call("DELETE", "/api/playlists/nonsense")).status, 404);
});

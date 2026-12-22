// Guests adding songs, tried for real: the TV app on an emulator, signed in to the real server
// with sample songs, and two guests adding to its queue the way their phones would. Checks what
// ends up on the TV and saves a picture of each screen into android/out/shots. Runs in GitHub
// Actions (android-shots.yml, "guests.mjs"); the emulator reaches the server at 10.0.2.2.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(import.meta.dirname, "../../..");
const out = path.join(root, "android/out/shots");
mkdirSync(out, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "lodestar-"));
const PORT = 3999;
const SERVER = `http://localhost:${PORT}`;
const PKG = "com.aldarbs.lodestar.tv";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const adb = (...args) => execFileSync("adb", args, { maxBuffer: 64e6 });
const key = async (...names) => { for (const n of names) { adb("shell", "input", "keyevent", `KEYCODE_${n}`); await wait(700); } };
const shot = async (name, after = 1500) => { await wait(after); writeFileSync(path.join(out, `${name}.png`), adb("exec-out", "screencap", "-p")); console.log(`Saved ${name}`); };

async function call(cookie, method, route, body) {
  const r = await fetch(SERVER + route, { method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
// For the log when a check fails: what's in front, the words on screen, which button has focus, and a picture.
function describeScreen() {
  try {
    console.log(adb("shell", "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'").toString().trim());
    adb("shell", "uiautomator", "dump", "/data/local/tmp/screen.xml");
    for (const [node] of adb("shell", "cat", "/data/local/tmp/screen.xml").toString().matchAll(/<node [^>]*>/g)) {
      const words = [...node.matchAll(/ (?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).join(" / ");
      const focused = node.includes('focused="true"');
      if (words || focused) console.log(`${focused ? "FOCUS " : "      "}${words} ${/bounds="([^"]+)"/.exec(node)?.[1]}`);
    }
    writeFileSync(path.join(out, "failed.png"), adb("exec-out", "screencap", "-p"));
  } catch (e) { console.log(`Couldn't read the screen: ${e.message}`); }
}
async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await check(); if (last) return last; } catch (e) { last = e; }
    await wait(500);
  }
  describeScreen();
  throw new Error(`Gave up waiting: ${what} (${last instanceof Error ? last.message : JSON.stringify(last)})`);
}

// ---- The server, with the sample library and one soft tone as every song's file
const log = path.join(out, "server.log");
const fd = openSync(log, "w");
const server = spawn("node", ["--disable-warning=ExperimentalWarning", "src/main.ts"], {
  cwd: path.join(root, "server"), stdio: ["ignore", fd, fd], env: { ...process.env, DATA_DIR: data, PORT: String(PORT), WEB_DIR: "public" },
});
process.on("exit", () => server.kill());
await until("the server", async () => (await fetch(`${SERVER}/api/setup`)).ok);

const rate = 22050, secs = 120, wav = Buffer.alloc(44 + rate * secs * 2);
wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(rate * secs * 2, 40);
for (let i = 0; i < rate * secs; i++) {
  const t = i / rate;
  const v = [110, 220, 440, 880, 1760, 3520].reduce((s, f, n) => s + Math.sin(2 * Math.PI * f * t) * 0.28 / (n + 1), 0) * (0.55 + 0.45 * Math.sin(4 * Math.PI * t));
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 20000), 44 + i * 2);
}
const tone = path.join(data, "tone.wav");
writeFileSync(tone, wav);

const songs = JSON.parse(readFileSync(path.join(root, "android/tools/shots/fixtures/library.json"), "utf8")).tracks.filter((t) => t.state === "ready");
const db = new DatabaseSync(path.join(data, "lodestar.sqlite"));
db.exec("PRAGMA busy_timeout = 5000");
songs.forEach((t, i) => {
  db.prepare("INSERT OR IGNORE INTO albums (id, artist_name, title, cover, track_count, fetched_at) VALUES (?, ?, ?, ?, ?, ?)").run(t.albumId, t.artist, t.album, t.cover, t.albumTrackCount, Date.now());
  db.prepare("INSERT INTO tracks (id, album_id, artist_name, title, disc, number, duration_s) VALUES (?, ?, ?, ?, ?, ?, ?)").run(t.id, t.albumId, t.artist, t.title, t.disc, t.number, secs);
  db.prepare("INSERT INTO stars (track_id, starred_at) VALUES (?, ?)").run(t.id, Date.now() - i * 1000);
  db.prepare("INSERT INTO files (track_id, path, dysk_path, format, added_at) VALUES (?, ?, ?, 'wav', ?)").run(t.id, tone, tone, Date.now());
});
db.close();
const by = (artist) => songs.filter((t) => t.artist === artist);
const [monkeys, impala] = [by("Arctic Monkeys").slice(0, 5), by("Tame Impala").slice(0, 5)];
const picked = by("Fleetwood Mac")[1];

// ---- The TV, signed in as if the phone had approved it
const owner = (await call(null, "POST", "/api/register", { name: "Sam", username: "tester", password: "not-a-real-one" })).cookie;
const device = (await call(owner, "POST", "/api/devices", { name: "Living room" })).body;
const tvCookie = `${device.cookie}=${device.session}`;
adb("install", "-r", "-g", path.join(root, "android/tv/build/outputs/apk/debug/tv-debug.apk"));
const prefs = path.join(data, "lodestar.xml");
writeFileSync(prefs, `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><string name="server">http://10.0.2.2:${PORT}</string><set name="cookies"><string>${tvCookie}; Max-Age=8640000; Path=/; HttpOnly</string></set></map>\n`);
adb("push", prefs, "/data/local/tmp/lodestar.xml");
adb("shell", "chmod 644 /data/local/tmp/lodestar.xml");
adb("shell", `run-as ${PKG} sh -c 'mkdir -p shared_prefs && cp /data/local/tmp/lodestar.xml shared_prefs/lodestar.xml'`);
const launch = () => adb("shell", "am", "start", "-n", `${PKG}/.TvActivity`);
launch();

const tv = async () => (await call(owner, "GET", "/api/remote/players")).body.players[0];
const { id } = await until("the TV to connect", tv, 90_000);
const phone = (body) => call(owner, "POST", `/api/remote/players/${id}`, body);
const queue = (s) => s.upNext.map((t) => t.id);
const settled = (what, check) => until(what, async () => { const s = (await tv())?.state; return s && check(s) ? s : null; });

await phone({ action: "play", trackIds: monkeys.map((t) => t.id), startId: monkeys[0].id });
await settled("the first song", (s) => s.playing && s.track?.id === monkeys[0].id && s.upNext.length === 4);
await shot("01-player", 4000);

// Up next, then the button above the songs, then the code.
await key("DPAD_RIGHT", "DPAD_RIGHT", "DPAD_CENTER");
await shot("02-up-next");
await key("DPAD_UP");
await shot("03-up-next-guest-button", 500);
await key("DPAD_CENTER");
await until("the TV to turn guests on", () => readFileSync(log, "utf8").includes("Guest link turned on"));
await shot("04-code", 2500);
const link = (await call(tvCookie, "POST", "/api/remote/guests")).body;
const code = (file) => execFileSync("zbarimg", ["--raw", "-q", path.join(out, file)]).toString().trim();
assert.equal(code("04-code.png"), `http://10.0.2.2:${PORT}${link.path}`, "the code on the TV reads as the link");

const join = async (name) => (await call(null, "POST", "/api/guest/join", { token: link.path.split("#")[1], name })).cookie;
const [mia, leo] = [await join("Mia"), await join("Leo")];
const add = (who, song) => call(who, "POST", `/api/guest/songs/${song.id}`);

// A song that wasn't queued, and one that was due later: both play next, in the order added.
const last = monkeys[4];
assert.equal((await add(mia, picked)).status, 200);
await settled("Mia's song", (s) => s.upNext[0]?.id === picked.id && s.upNext[0].by === "Mia");
await shot("05-added-note", 0);
assert.equal((await add(leo, last)).status, 200);
const wanted = [picked, last, ...monkeys.slice(1, 4)].map((t) => t.id);
let s = await settled("Leo's song", (x) => x.upNext[1]?.id === last.id);
assert.deepEqual(queue(s), wanted);

// Shuffle and back: guests' songs stay next.
await phone({ action: "shuffle", on: true });
s = await settled("shuffle on", (x) => x.shuffle);
assert.deepEqual(queue(s).slice(0, 2), wanted.slice(0, 2));
assert.equal(s.upNext.length, 5);
await phone({ action: "shuffle", on: false });
s = await settled("shuffle off", (x) => !x.shuffle);
assert.deepEqual(queue(s), wanted);

// The code stays in the corner of Full screen, and scans there too.
await key("DPAD_CENTER");
await shot("06-full-screen", 3000);
assert.equal(code("06-full-screen.png"), `http://10.0.2.2:${PORT}${link.path}`, "the corner code reads as the link");
await key("BACK", "BACK");
await shot("07-up-next-with-guests", 1000);
await key("BACK");

// Starting something else keeps what guests are waiting for.
await phone({ action: "play", trackIds: impala.map((t) => t.id), startId: impala[1].id });
s = await settled("the other album", (x) => x.track?.id === impala[1].id && x.upNext.length === 5);
assert.deepEqual(queue(s), [picked, last, ...impala.slice(2)].map((t) => t.id));

await phone({ action: "next" });
s = await settled("Mia's song to play", (x) => x.track?.id === picked.id);
assert.equal(s.track.by, "Mia");
assert.equal(s.upNext[0].id, last.id);
await shot("08-guest-song-playing", 2500);
assert.equal((await call(mia, "DELETE", `/api/guest/songs/${last.id}`)).status, 403, "only your own song comes out");
assert.equal((await call(leo, "DELETE", `/api/guest/songs/${last.id}`)).status, 200);
s = await settled("Leo's song to go", (x) => x.upNext[0]?.id !== last.id);
assert.deepEqual(queue(s), impala.slice(2).map((t) => t.id));

// The sleep timer set to the end of the album: a guest's song in the middle doesn't end it early.
await phone({ action: "play", trackIds: [...monkeys.slice(0, 2), impala[0]].map((t) => t.id), startId: monkeys[0].id });
await settled("the album again", (x) => x.track?.id === monkeys[0].id && x.playing);
await phone({ action: "sleep", sleep: "album" });
await settled("the sleep timer", (x) => x.sleep?.mode === "album");
assert.equal((await add(mia, by("Daft Punk")[0])).status, 200);
await settled("the song in the album", (x) => x.upNext[0]?.id === by("Daft Punk")[0].id);
const toTheEnd = () => phone({ action: "seek", positionMs: (secs - 4) * 1000 });
await toTheEnd();
await settled("the guest's song mid-album", (x) => x.playing && x.track?.id === by("Daft Punk")[0].id);
await toTheEnd();
await settled("back to the album", (x) => x.playing && x.track?.id === monkeys[1].id);
await toTheEnd();
await settled("the album's end to stop it", (x) => !x.playing && !x.sleep);
assert.equal((await tv()).state.track.id, monkeys[1].id, "it stopped on the album's last song");
await phone({ action: "play", trackIds: impala.map((t) => t.id), startId: impala[1].id });
await settled("the other album again", (x) => x.playing && x.track?.id === impala[1].id);

// Paused, with the TV showing something else: guests can't start it up.
await phone({ action: "pause" });
await settled("a pause", (x) => !x.playing);
assert.equal((await add(leo, last)).status, 200, "paused on screen still takes songs");
s = await settled("the song while paused", (x) => x.upNext[0]?.id === last.id);
assert.equal(s.playing, false, "adding never un-pauses");
await key("HOME");
await settled("the TV's home screen", (x) => !x.onScreen);
assert.equal((await add(mia, by("Radiohead")[0])).status, 409);

// Opened again with nothing queued: the link is still on, and the first song added starts.
adb("shell", "am", "force-stop", PKG);
await until("the TV to go", async () => !(await tv()));
launch();
await settled("the TV back", (x) => x.onScreen && !x.track);
assert.equal((await add(mia, picked)).status, 200);
await settled("music from nothing", (x) => x.playing && x.track?.id === picked.id && x.track.by === "Mia");
await shot("09-started-by-a-guest", 1000);

// Turned off: guests are out at once.
await call(tvCookie, "DELETE", "/api/remote/guests");
assert.equal((await call(mia, "GET", "/api/guest/now")).status, 410);
console.log("Everything checked out");
process.exit(0);

// Playlists, tried for real: `playlists.mjs phone` or `playlists.mjs tv` runs that app on an
// emulator, signed in to the real server with sample songs, and makes, fills, reorders and
// deletes a playlist by touch or by remote. Checks what the server ends up with and saves a
// picture of each screen into android/out/shots. Runs in GitHub Actions (android-shots.yml);
// the emulator reaches the server at 10.0.2.2.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const onTv = process.argv[2] === "tv";
const root = path.resolve(import.meta.dirname, "../../..");
const out = path.join(root, "android/out/shots");
mkdirSync(out, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "lodestar-"));
const PORT = 3999;
const SERVER = `http://localhost:${PORT}`;
const PKG = onTv ? "com.aldarbs.lodestar.tv" : "com.aldarbs.lodestar";
const ACTIVITY = `${PKG}/.${onTv ? "TvActivity" : "MainActivity"}`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const adb = (...args) => execFileSync("adb", args, { maxBuffer: 64e6, stdio: ["ignore", "pipe", "pipe"] });
const step = (text) => console.log(`- ${text}`);
const shot = async (name, after = 1200) => { await wait(after); writeFileSync(path.join(out, `${name}.png`), adb("exec-out", "screencap", "-p")); };

let cookie;
async function call(method, route, body) {
  const r = await fetch(SERVER + route, { method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get("set-cookie")?.split(";")[0];
  if (set && !cookie) cookie = set;
  return r.json().catch(() => null);
}
async function until(what, check, ms = 20_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await check(); if (last) return last; } catch (e) { last = e; }
    await wait(400);
  }
  await shot("failed", 0);
  throw new Error(`Gave up waiting: ${what} (${last instanceof Error ? last.message : JSON.stringify(last)})`);
}

// ---- What's on the screen: every piece of text, where it is, and what has the focus
function screen() {
  adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
  const xml = adb("exec-out", "cat", "/sdcard/ui.xml").toString();
  const plain = (s) => s.replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const nodes = [...xml.matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const of = (name) => plain(tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? "");
    const [x1, y1, x2, y2] = of("bounds").match(/-?\d+/g).map(Number);
    return { text: of("text") || of("content-desc"), focused: of("focused") === "true", x1, y1, x2, y2, x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
  });
  // The slow emulator sometimes says one of its own apps isn't responding: let it carry on.
  const stuck = nodes.some((n) => n.text.endsWith("isn't responding")) && nodes.find((n) => n.text === "Wait");
  if (stuck) adb("shell", "input", "tap", String(stuck.x), String(stuck.y));
  return stuck ? [] : nodes;
}
const find = (text) => until(`"${text}" on screen`, () => screen().find((n) => n.text === text));
const focusedText = () => {
  const nodes = screen();
  const f = nodes.filter((n) => n.focused).at(-1);
  return f ? nodes.filter((n) => n.text && n.x1 >= f.x1 && n.x2 <= f.x2 && n.y1 >= f.y1 && n.y2 <= f.y2).map((n) => n.text) : [];
};

// ---- The server, with the sample library and one soft tone as every song's file
const fd = openSync(path.join(out, "server.log"), "w");
const server = spawn("node", ["--disable-warning=ExperimentalWarning", "src/main.ts"], {
  cwd: path.join(root, "server"), stdio: ["ignore", fd, fd], env: { ...process.env, DATA_DIR: data, PORT: String(PORT), WEB_DIR: "public" },
});
process.on("exit", () => server.kill());
await until("the server", async () => (await fetch(`${SERVER}/api/setup`)).ok);

const rate = 22050, secs = 120, wav = Buffer.alloc(44 + rate * secs * 2);
wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(rate * secs * 2, 40);
for (let i = 0; i < rate * secs; i++) wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 6000), 44 + i * 2);
const tone = path.join(data, "tone.wav");
writeFileSync(tone, wav);

// One song from each album first, so the newest stars have different covers.
const all = JSON.parse(readFileSync(path.join(root, "android/tools/shots/fixtures/library.json"), "utf8")).tracks.filter((t) => t.state === "ready");
const firsts = all.filter((t, i) => all.findIndex((o) => o.albumId === t.albumId) === i);
const songs = [...firsts, ...all.filter((t) => !firsts.includes(t))];
const db = new DatabaseSync(path.join(data, "lodestar.sqlite"));
db.exec("PRAGMA busy_timeout = 5000");
songs.forEach((t, i) => {
  db.prepare("INSERT OR IGNORE INTO albums (id, artist_name, title, cover, track_count, fetched_at) VALUES (?, ?, ?, ?, ?, ?)").run(t.albumId, t.artist, t.album, t.cover, t.albumTrackCount, Date.now());
  db.prepare("INSERT INTO tracks (id, album_id, artist_name, title, disc, number, duration_s) VALUES (?, ?, ?, ?, ?, ?, ?)").run(t.id, t.albumId, t.artist, t.title, t.disc, t.number, secs);
  db.prepare("INSERT INTO stars (track_id, starred_at) VALUES (?, ?)").run(t.id, Date.now() - i * 1000);
  db.prepare("INSERT INTO files (track_id, path, dysk_path, format, added_at) VALUES (?, ?, ?, 'wav', ?)").run(t.id, tone, tone, Date.now());
});
db.close();
const [a, b, c, d] = songs;

// ---- The app, already signed in
await call("POST", "/api/register", { name: "Sam", username: "tester", password: "not-a-real-one" });
const device = await call("POST", "/api/devices", { name: "Emulator" });
adb("install", "-r", "-g", path.join(root, `android/${onTv ? "tv/build/outputs/apk/debug/tv" : "app/build/outputs/apk/debug/app"}-debug.apk`));
const prefs = path.join(data, "lodestar.xml");
writeFileSync(prefs, `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map><string name="server">http://10.0.2.2:${PORT}</string><set name="cookies"><string>${device.cookie}=${device.session}; Max-Age=8640000; Path=/; HttpOnly</string></set></map>\n`);
adb("shell", "settings", "put", "global", "hide_error_dialogs", "1");
adb("push", prefs, "/data/local/tmp/lodestar.xml");
adb("shell", "chmod 644 /data/local/tmp/lodestar.xml");
adb("shell", `run-as ${PKG} sh -c 'mkdir -p shared_prefs && cp /data/local/tmp/lodestar.xml shared_prefs/lodestar.xml'`);
adb("shell", "am", "start", "-n", ACTIVITY);

const lists = async () => (await call("GET", "/api/playlists")).playlists;
const holds = (what, name, ids) => until(what, async () => {
  const p = (await lists()).find((l) => l.name === name);
  return p && JSON.stringify(p.trackIds) === JSON.stringify(ids.map((t) => t.id)) ? p : null;
});

if (onTv) await tv(); else await phone();
console.log("Everything checked out");
process.exit(0);

async function phone() {
  const tap = async (text) => { const n = await find(text); adb("shell", "input", "tap", String(n.x), String(n.y)); await wait(600); };
  const hold = async (text) => { const n = await find(text); adb("shell", "input", "swipe", ...[n.x, n.y, n.x, n.y, 900].map(String)); await wait(600); };
  const steer = (command) => adb("shell", "am", "start", "-n", ACTIVITY, "--es", "shot", `'${command}'`);
  await until("the app", () => screen().some((n) => n.text === "Library"), 90_000);
  steer("tab:library");
  await wait(1500);
  steer("library:playlists");
  await find("New playlist");
  await shot("01-no-playlists");

  step("make one, and add songs to it");
  await tap("New playlist");
  await find("Create");
  await shot("02-name");
  adb("shell", "input", "text", "Sunday%smorning");
  await wait(500);
  await tap("Create");
  await find("Add songs");
  for (const t of [a, b, c, d]) await tap(t.title);
  await holds("four songs", "Sunday morning", [a, b, c, d]);
  await shot("03-add-songs");
  await tap("Done");
  await find("Shuffle");
  await shot("04-playlist");

  step("drag the first song to third");
  await tap("Edit");
  const from = await find(`Move ${a.title}`), to = await find(`Move ${c.title}`);
  adb("shell", "input", "motionevent", "DOWN", String(from.x), String(from.y));
  const end = to.y + 25;
  for (let i = 1; i <= 12; i++) adb("shell", "input", "motionevent", "MOVE", String(from.x), String(Math.round(from.y + ((end - from.y) * i) / 12)));
  await shot("05-dragging", 300);
  adb("shell", "input", "motionevent", "UP", String(from.x), String(end));
  await holds("the new order", "Sunday morning", [b, c, a, d]);

  step("take one out, and Undo");
  await tap(`Take ${c.title} out`);
  await holds("one fewer", "Sunday morning", [b, a, d]);
  await tap("Undo");
  await holds("it back in its place", "Sunday morning", [b, c, a, d]);

  step("rename it");
  const field = await find("Sunday morning");
  adb("shell", "input", "tap", String(field.x2 - 10), String(field.y));
  await wait(800);
  adb("shell", "input", "keyevent", "KEYCODE_MOVE_END");
  adb("shell", "input", "text", "s");
  await shot("06-editing");
  await tap("Done");
  await holds("the new name", "Sunday mornings", [b, c, a, d]);

  step("add a song by holding it");
  adb("shell", "input", "keyevent", "KEYCODE_BACK");
  await wait(800);
  await find("Sunday mornings");
  await shot("07-playlists");
  steer("library:songs");
  await wait(800);
  await hold(songs[4].title);
  await shot("08-song-sheet");
  await tap("Add to a playlist");
  await tap("Sunday mornings");
  await holds("the held song", "Sunday mornings", [b, c, a, d, songs[4]]);
  await shot("09-add-to");
  await tap("Done");

  step("play it, and add from the player");
  steer("library:playlists");
  await tap("Sunday mornings");
  await tap("Play");
  await wait(2500);
  steer("player:open");
  await shot("10-player", 2500);
  steer("player:close");
  adb("shell", "input", "keyevent", "KEYCODE_MEDIA_PAUSE");
  await wait(1500);

  step("delete it, and Undo");
  await tap("Edit");
  await tap("Delete playlist");
  await until("it to go", async () => !(await lists()).length);
  await tap("Undo");
  await holds("it back", "Sunday mornings", [b, c, a, d, songs[4]]);
  await shot("11-back");
}

async function tv() {
  const press = async (...names) => { for (const n of names) { adb("shell", "input", "keyevent", `KEYCODE_${n}`); await wait(500); } };
  const holdOk = async () => { adb("shell", "input", "keyevent", "--longpress", "KEYCODE_DPAD_CENTER"); await wait(700); };
  // Presses one way until the remote is on something that says this.
  const walk = async (way, text, most = 14) => {
    const seen = [];
    for (let i = 0; i <= most; i++) {
      const now = focusedText();
      if (now.includes(text)) return;
      seen.push(now.join("/"));
      await press(`DPAD_${way}`);
    }
    await shot("failed", 0);
    throw new Error(`Never got to "${text}" going ${way}: ${seen.join(" > ")}`);
  };
  await until("the app", () => focusedText().length, 90_000);
  await wait(3000);
  await walk("LEFT", "Your stars");
  await press("DPAD_CENTER");
  await find("Shuffle all");
  await walk("RIGHT", "Playlists");
  await press("DPAD_CENTER");
  await find("New playlist");
  await shot("01-no-playlists");

  step("make one with the letters, and add songs to it");
  // (A tile's name sits under it, outside what the remote lands on.)
  await press("DPAD_DOWN");
  await press("DPAD_CENTER");
  await find("Or pick a name");
  await walk("RIGHT", "c");
  await press("DPAD_CENTER", "DPAD_LEFT", "DPAD_LEFT", "DPAD_CENTER", "DPAD_RIGHT", "DPAD_CENTER");
  await find("Cab▏");
  await shot("02-name");
  await walk("RIGHT", "Create");
  await press("DPAD_CENTER");
  await until("the songs to choose from", () => focusedText().includes(a.title));
  await press("DPAD_CENTER", "DPAD_DOWN", "DPAD_CENTER", "DPAD_DOWN", "DPAD_CENTER", "DPAD_DOWN", "DPAD_CENTER");
  await holds("four songs", "Cab", [a, b, c, d]);
  await shot("03-add-songs");
  await press("BACK");
  await until("the playlist", () => focusedText().includes("Play"));
  await shot("04-playlist");

  step("hold OK to take one out, and again to put it back");
  await walk("DOWN", b.title);
  await holdOk();
  await holds("one fewer", "Cab", [a, c, d]);
  await shot("05-taken-out", 300);
  assert.ok(focusedText().includes(b.title), "still on the song that was taken out");
  await holdOk();
  await holds("it back in its place", "Cab", [a, b, c, d]);

  step("rename it with a picked letter");
  await press("DPAD_UP", "DPAD_UP");
  await walk("LEFT", "Play", 5);
  await walk("RIGHT", "Rename");
  await press("DPAD_CENTER");
  await until("the letters", () => focusedText().includes("a"));
  await walk("RIGHT", "b");
  await press("DPAD_CENTER");
  await walk("RIGHT", "Save");
  await press("DPAD_CENTER");
  await holds("the new name", "Cabb", [a, b, c, d]);

  step("play it, and take what's on out from the player");
  await until("the page again", () => focusedText().includes("Rename"));
  await walk("LEFT", "Play");
  await press("DPAD_CENTER");
  const playing = await until("the first song", async () => { const s = (await call("GET", "/api/remote/players")).players[0]?.state; return s?.playing && s.track; }, 30_000);
  assert.equal(playing.id, a.id);
  await press("DPAD_LEFT", "DPAD_LEFT");
  await shot("06-player");
  await press("DPAD_CENTER", "DPAD_DOWN");
  await shot("07-add-to");
  await press("DPAD_CENTER");
  await holds("the playing song gone", "Cabb", [b, c, d]);
  await press("DPAD_CENTER");
  await holds("the playing song last", "Cabb", [b, c, d, a]);
  await press("BACK");
  await shot("08-player-again");
  await press("MEDIA_PAUSE");
  await press("BACK");

  step("delete it, with a second press");
  await wait(1500);
  await until("the page", () => focusedText().includes("Play"));
  await walk("RIGHT", "Delete");
  await press("DPAD_CENTER");
  await shot("09-sure", 200);
  assert.equal((await lists()).length, 1);
  await wait(4000);
  await press("DPAD_CENTER", "DPAD_CENTER");
  await until("it to go", async () => !(await lists()).length);
  await find("New playlist");
  await shot("10-deleted");
}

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

const tv = async () => (await call(owner, "GET", "/api/remote/players")).body.players[0];

// TEMPORARY: only opening the guests' code, over and over from a cold start, until it gets stuck.
const opened = () => readFileSync(log, "utf8").split("Guest link turned on").length - 1;
const sh = (cmd) => { try { return adb("shell", cmd).toString().trim(); } catch (e) { return String(e.message); } };
let bad = 0;
for (let n = 1; n <= 8 && !bad; n++) {
  if (n > 1) {
    adb("shell", "am", "force-stop", PKG);
    await until("the TV to go", async () => !(await tv()));
    sh(`pm clear ${PKG}`); sh(`cmd package compile --reset ${PKG}`);
    adb("shell", `run-as ${PKG} sh -c 'mkdir -p shared_prefs && cp /data/local/tmp/lodestar.xml shared_prefs/lodestar.xml'`);
  }
  sh("logcat -b events -c"); sh("logcat -c");
  launch();
  const { id } = await until("the TV to connect", tv, 90_000);
  const phone = (body) => call(owner, "POST", `/api/remote/players/${id}`, body);
  await phone({ action: "play", trackIds: monkeys.map((t) => t.id), startId: monkeys[0].id });
  await until("the first song", async () => { const x = (await tv())?.state; return x?.playing && x.track?.id === monkeys[0].id; });
  await wait(4000);
  const before = opened();
  const frames = [["a-start", adb("exec-out", "screencap", "-p")]];
  console.log(`Go ${n}: ${sh("date +%T.%N")} touch mode: ${sh("dumpsys window | grep -i -m3 touchmode")}`);
  for (const k of ["DPAD_RIGHT", "DPAD_RIGHT", "DPAD_CENTER", "DPAD_UP", "DPAD_CENTER"]) {
    const at = sh("date +%T.%N");
    await key(k);
    const x = (await tv())?.state;
    console.log(`  ${k} at ${at}: playing ${x?.playing}, song ${x?.track?.id === monkeys[0].id ? "same" : x?.track?.title}`);
    frames.push([`${"bcdef"[frames.length - 1]}-${k}`, adb("exec-out", "screencap", "-p")]);
  }
  await wait(4000);
  if (opened() > before) { console.log(`Go ${n}: opened`); await call(tvCookie, "DELETE", "/api/remote/guests"); continue; }
  bad = n;
  console.log(`Go ${n}: STUCK`);
  for (const [name, png] of frames) writeFileSync(path.join(out, `stuck-${name}.png`), png);
  console.log(sh("logcat -b events -d -v time | grep -E 'input_focus|wm_|am_' | tail -60"));
  console.log(sh(`logcat -d -v time | grep -iE 'lodestar|InputDispatcher|ANR|Choreographer|tvlauncher|channel' | tail -60`));
}
console.log(bad ? "Stuck once" : "Never stuck");
process.exit(bad ? 1 : 0);

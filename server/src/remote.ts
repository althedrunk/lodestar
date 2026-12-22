// Play on: your phone controls Lodestar on a TV. The TV keeps a connection open here
// (/api/remote/listen, server-sent events) and says what it's playing; the phone lists the TVs
// that are listening and sends them commands. Nothing is stored: a TV is listed only while
// it's connected. The TV also says whether shuffle and repeat are on and what's up next, so the
// phone can show the TV's player as it is and control all of it, volume included.
//
// The phone keeps its own line open (/api/remote/watch) while it's using Play on, and hears
// straight away whenever a TV connects, goes, or changes what it's doing, instead of asking
// every second or two.

import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { sessionDevice, sessionUser } from "./auth.ts";
import { get, now } from "./db.ts";

// by: the guest who added it (see guests.ts), if one did.
export type RemoteTrack = { id: string; title: string; artist: string; cover: string | null; durationS: number | null; albumId: string | null; album: string | null; by?: string };
export interface PlayerState {
  playing: boolean;
  track: RemoteTrack | null;
  positionMs: number;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  preview: boolean;
  upNext: RemoteTrack[];
  // The TV's volume, in its own steps. fixed: the TV can only be turned up or down a step
  // (its sound goes to an amplifier or TV that keeps the level), so there's no level to show.
  volume: { level: number; max: number; fixed: boolean } | null;
  // Whether Lodestar is what's showing on the TV, rather than playing behind something else.
  onScreen: boolean;
  // The TV's sleep timer: stopping after some minutes (endsInMs from "at"), or at the end of the song or album.
  sleep: { mode: "minutes" | "song" | "album"; endsInMs: number | null } | null;
  at: number;
}

const REPEAT = new Set(["off", "all", "one"]);
// What the TV sent for a song, kept to the fields the phone shows.
function trackOf(t: unknown): RemoteTrack | null {
  if (!t || typeof t !== "object") return null;
  const x = t as Record<string, unknown>;
  if (typeof x.id !== "string") return null;
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : null);
  return {
    id: x.id, title: text(x.title) ?? "", artist: text(x.artist) ?? "", cover: text(x.cover),
    durationS: typeof x.durationS === "number" ? x.durationS : null, albumId: text(x.albumId), album: text(x.album),
    ...(typeof x.by === "string" && x.by ? { by: x.by.slice(0, 40) } : {}),
  };
}

interface Listener { id: string; userId: number; name: string; state: PlayerState | null; send: (command: object) => Promise<void> }

const players = new Map<string, Listener>();

// Your stars changing anywhere (the phone, the website, an import landing a file): TVs hear a
// "library" event so they load your stars again without being restarted. Checked every few
// seconds while any TV is connected, from a quick summary of the stars and files tables, so
// every way a star or file changes is caught without each one having to say so.
function libraryStamp(): string {
  const s = get<{ n: number; a: number | null; r: number | null }>("SELECT COUNT(*) AS n, MAX(starred_at) AS a, MAX(removed_at) AS r FROM stars");
  const f = get<{ n: number; a: number | null }>("SELECT COUNT(*) AS n, MAX(added_at) AS a FROM files");
  return `${s?.n}|${s?.a}|${s?.r}|${f?.n}|${f?.a}`;
}
let stamp: string | null = null;
setInterval(() => {
  if (players.size === 0) { stamp = null; return; }
  const next = libraryStamp();
  if (stamp !== null && next !== stamp) {
    for (const p of players.values()) p.send({ action: "library" }).catch(() => {});
  }
  stamp = next;
}, 4_000).unref();

// Phones watching for changes, by account.
interface Watcher { userId: number; send: (list: ReturnType<typeof listPlayers>) => Promise<unknown> }
const watchers = new Set<Watcher>();
function changed(userId: number) {
  const list = listPlayers(userId);
  for (const w of watchers) if (w.userId === userId) w.send(list).catch(() => watchers.delete(w));
}

const ACTIONS = new Set(["play", "preview", "toggle", "pause", "resume", "next", "previous", "seek", "shuffle", "repeat", "jump", "volume", "sleep"]);

const SLEEP_MODES = new Set(["minutes", "song", "album"]);
function sleepOf(v: unknown): PlayerState["sleep"] {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  if (!SLEEP_MODES.has(String(x.mode))) return null;
  const ends = Number(x.endsInMs);
  return { mode: x.mode as "minutes" | "song" | "album", endsInMs: Number.isFinite(ends) ? Math.max(0, ends) : null };
}

function volumeOf(v: unknown): PlayerState["volume"] {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  const max = Number(x.max), level = Number(x.level);
  if (!Number.isFinite(max) || max <= 0 || max > 1000 || !Number.isFinite(level)) return null;
  return { level: Math.max(0, Math.min(max, Math.round(level))), max: Math.round(max), fixed: x.fixed === true };
}

// guests: the guest link the TV has on, if any, so a TV that reconnects knows whether to show it.
export function listen(c: Context, guests: (tvId: string) => object | null) {
  const user = sessionUser(c);
  const device = sessionDevice(c);
  if (!user || !device) return c.json({ error: "Unauthorised" }, 401);
  const name = (device.name || c.req.query("name") || "TV").slice(0, 60);
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache");
  return streamSSE(c, async (stream) => {
    const me: Listener = {
      id: device.id, userId: user.id, name, state: players.get(device.id)?.state ?? null,
      send: (command) => stream.writeSSE({ event: "command", data: JSON.stringify(command) }),
    };
    players.set(device.id, me);
    changed(user.id);
    let open = true;
    const gone = () => {
      if (players.get(device.id) !== me) return;
      players.delete(device.id);
      changed(user.id);
    };
    stream.onAbort(() => {
      open = false;
      gone();
    });
    await stream.writeSSE({ event: "hello", data: JSON.stringify({ id: device.id, guests: guests(device.id) }) });
    // A ping now and then keeps proxies from closing a quiet connection.
    while (open) {
      await stream.sleep(20_000);
      if (open) await stream.writeSSE({ event: "ping", data: String(now()) }).catch(() => { open = false; });
    }
    gone();
  });
}

// The phone's side: the TVs as they are now, then again each time anything about them changes.
export function watch(c: Context) {
  const user = sessionUser(c);
  if (!user) return c.json({ error: "Unauthorised" }, 401);
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache");
  return streamSSE(c, async (stream) => {
    const me: Watcher = { userId: user.id, send: (list) => stream.writeSSE({ event: "players", data: JSON.stringify({ players: list }) }) };
    watchers.add(me);
    let open = true;
    stream.onAbort(() => { open = false; watchers.delete(me); });
    await me.send(listPlayers(user.id));
    while (open) {
      await stream.sleep(20_000);
      if (open) await stream.writeSSE({ event: "ping", data: String(now()) }).catch(() => { open = false; });
    }
    watchers.delete(me);
  });
}

export function saveState(c: Context, body: Record<string, unknown>) {
  const device = sessionDevice(c);
  const player = device ? players.get(device.id) : undefined;
  if (!player) return false;
  player.state = {
    playing: !!body.playing,
    track: trackOf(body.track),
    positionMs: Number(body.positionMs) || 0,
    shuffle: body.shuffle === true,
    repeat: REPEAT.has(String(body.repeat)) ? body.repeat as PlayerState["repeat"] : "off",
    preview: body.preview === true,
    upNext: Array.isArray(body.upNext) ? body.upNext.slice(0, 30).map(trackOf).filter((t): t is RemoteTrack => t !== null) : [],
    volume: volumeOf(body.volume),
    onScreen: body.onScreen === true,
    sleep: sleepOf(body.sleep),
    at: now(),
  };
  changed(player.userId);
  return true;
}

// ageMs: how long ago the TV said so, for the phone to move the seek bar on from there.
export function listPlayers(userId: number) {
  return [...players.values()].filter((p) => p.userId === userId)
    .map((p) => ({ id: p.id, name: p.name, state: p.state, ageMs: p.state ? now() - p.state.at : null }));
}

// For the guest link (guests.ts): one TV as it is now, and sending it something. A TV that's
// gone but whose line hasn't been noticed closing counts as not connected.
export function playerById(id: string): { state: PlayerState | null } | null {
  const player = players.get(id);
  return player ? { state: player.state } : null;
}

export async function sendTo(id: string, command: object): Promise<boolean> {
  const player = players.get(id);
  if (!player) return false;
  return player.send(command).then(() => true, () => false);
}

export async function command(userId: number, id: string, body: Record<string, unknown>): Promise<string | null> {
  const player = players.get(id);
  if (!player || player.userId !== userId) return "That TV isn't connected right now";
  const action = String(body.action ?? "");
  if (!ACTIONS.has(action)) return "Unknown action";
  const out: Record<string, unknown> = { action };
  if (Array.isArray(body.trackIds)) out.trackIds = body.trackIds.filter((x) => typeof x === "string").slice(0, 1000);
  if (typeof body.startId === "string") out.startId = body.startId;
  if (typeof body.shuffle === "boolean") out.shuffle = body.shuffle;
  if (typeof body.positionMs === "number") out.positionMs = body.positionMs;
  if (typeof body.on === "boolean") out.on = body.on;
  if (typeof body.mode === "string" && REPEAT.has(body.mode)) out.mode = body.mode;
  if (typeof body.trackId === "string") out.trackId = body.trackId;
  // Volume: a level in the TV's own steps, or a step up (1) or down (-1).
  if (typeof body.level === "number" && Number.isFinite(body.level)) out.level = Math.max(0, Math.round(body.level));
  if (body.step === 1 || body.step === -1) out.step = body.step;
  // Sleep timer: "off", "song", "album", or minutes as a number.
  if (typeof body.sleep === "string" && ["off", "song", "album"].includes(body.sleep)) out.sleep = body.sleep;
  if (typeof body.sleep === "number" && body.sleep > 0 && body.sleep <= 600) out.sleep = String(Math.round(body.sleep));
  if (body.song && typeof body.song === "object") out.song = body.song;
  await player.send(out);
  return null;
}

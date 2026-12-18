// Play on: your phone controls Lodestar on a TV. The TV keeps a connection open here
// (/api/remote/listen, server-sent events) and says what it's playing; the phone lists the TVs
// that are listening and sends them commands. Nothing is stored: a TV is listed only while
// it's connected. The TV also says whether shuffle and repeat are on and what's up next, so the
// phone can show the TV's player as it is and control all of it.

import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { sessionDevice, sessionUser } from "./auth.ts";
import { now } from "./db.ts";

type RemoteTrack = { id: string; title: string; artist: string; cover: string | null; durationS: number | null; albumId: string | null; album: string | null };
export interface PlayerState {
  playing: boolean;
  track: RemoteTrack | null;
  positionMs: number;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  preview: boolean;
  upNext: RemoteTrack[];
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
  };
}

interface Listener { id: string; userId: number; name: string; state: PlayerState | null; send: (command: object) => Promise<void> }

const players = new Map<string, Listener>();

const ACTIONS = new Set(["play", "preview", "toggle", "pause", "resume", "next", "previous", "seek", "shuffle", "repeat", "jump"]);

export function listen(c: Context) {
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
    let open = true;
    stream.onAbort(() => {
      open = false;
      if (players.get(device.id) === me) players.delete(device.id);
    });
    await stream.writeSSE({ event: "hello", data: JSON.stringify({ id: device.id }) });
    // A ping now and then keeps proxies from closing a quiet connection.
    while (open) {
      await stream.sleep(20_000);
      if (open) await stream.writeSSE({ event: "ping", data: String(now()) }).catch(() => { open = false; });
    }
    if (players.get(device.id) === me) players.delete(device.id);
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
    at: now(),
  };
  return true;
}

// ageMs: how long ago the TV said so, for the phone to move the seek bar on from there.
export function listPlayers(userId: number) {
  return [...players.values()].filter((p) => p.userId === userId)
    .map((p) => ({ id: p.id, name: p.name, state: p.state, ageMs: p.state ? now() - p.state.at : null }));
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
  if (body.song && typeof body.song === "object") out.song = body.song;
  await player.send(out);
  return null;
}

// Play on: your phone controls Lodestar on a TV. The TV keeps a connection open here
// (/api/remote/listen, server-sent events) and says what it's playing; the phone lists the TVs
// that are listening and sends them commands. Nothing is stored: a TV is listed only while
// it's connected.

import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { sessionDevice, sessionUser } from "./auth.ts";
import { now } from "./db.ts";

export interface PlayerState {
  playing: boolean;
  track: { id: string; title: string; artist: string; cover: string | null; durationS: number | null; albumId: string | null } | null;
  positionMs: number;
  at: number;
}

interface Listener { id: string; userId: number; name: string; state: PlayerState | null; send: (command: object) => Promise<void> }

const players = new Map<string, Listener>();

const ACTIONS = new Set(["play", "preview", "toggle", "pause", "resume", "next", "previous", "seek"]);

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

export function saveState(c: Context, body: Partial<PlayerState>) {
  const device = sessionDevice(c);
  const player = device ? players.get(device.id) : undefined;
  if (!player) return false;
  const t = body.track;
  player.state = {
    playing: !!body.playing,
    track: t && typeof t.id === "string" ? {
      id: t.id, title: String(t.title ?? ""), artist: String(t.artist ?? ""), cover: t.cover ?? null,
      durationS: typeof t.durationS === "number" ? t.durationS : null, albumId: t.albumId ?? null,
    } : null,
    positionMs: Number(body.positionMs) || 0,
    at: now(),
  };
  return true;
}

export function listPlayers(userId: number) {
  return [...players.values()].filter((p) => p.userId === userId).map((p) => ({ id: p.id, name: p.name, state: p.state }));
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
  if (body.song && typeof body.song === "object") out.song = body.song;
  await player.send(out);
  return null;
}

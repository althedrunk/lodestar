// Guests: the TV shows a QR code, and whoever scans it can add songs to what's playing there,
// with no account. This is the only part of the API that works without signing in once an
// account exists, so what a guest can do is a short list, all of it in this file:
//   - see what's playing on that one TV, and what's up next
//   - search the songs that are ready to play (never the wider catalogue, so a guest can't
//     make Lodestar find or download anything)
//   - add one of those songs, and take back one they added
// They can't pause, skip, change the volume, star, listen on their own phone or see your
// account, history or settings.
//
// The code holds a random token after the #, so it stays out of web server logs. Scanning it
// swaps the token for a cookie that's only ever sent to /api/guest. A link belongs to one TV and
// ends when it's turned off there, when that TV is signed out, after 12 hours, or when the
// server restarts (nothing is stored).
import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { artwork } from "./art.ts";
import { deviceSignedIn, isHttps } from "./auth.ts";
import { all, now } from "./db.ts";
import { log } from "./log.ts";
import * as remote from "./remote.ts";

const COOKIE = "lodestar_guest";
const LINK_LIFE = 12 * 3600_000;
const MAX_GUESTS = 60;     // on one link; past that, whoever's been quiet longest makes room
const EACH_WAITING = 5;    // songs one guest can have waiting, so everyone gets a turn
const ALL_WAITING = 25;    // and all guests together
const SETTLE = 6_000;      // how long the TV gets to report a song it was just sent

interface Guest { id: string; name: string; seen: number; hits: Map<string, { from: number; n: number }> }
interface Link {
  token: string; tvId: string; expires: number; timer: NodeJS.Timeout;
  guests: Map<string, Guest>;
  added: Map<string, { guest: string; at: number }>;   // by song
}
// By TV: each has one link at most.
const links = new Map<string, Link>();

// ---- The TV's side (signed in; see api.ts)

const linkView = (link: Link) => ({ path: `/guest#${link.token}`, expiresAt: link.expires });

// The TV's link as it stands, for a TV that's just connected.
export function linkFor(tvId: string) {
  const link = links.get(tvId);
  return link && link.expires > now() ? linkView(link) : null;
}

export function openLink(tvId: string) {
  const current = linkFor(tvId);
  if (current) return current;
  closeLink(tvId);
  const link: Link = {
    token: randomBytes(24).toString("base64url"), tvId, expires: now() + LINK_LIFE,
    timer: setTimeout(() => closeLink(tvId), LINK_LIFE).unref(), guests: new Map(), added: new Map(),
  };
  links.set(tvId, link);
  log.info("Guest link turned on");
  return linkView(link);
}

export function closeLink(tvId: string) {
  const link = links.get(tvId);
  if (!link) return;
  clearTimeout(link.timer);
  links.delete(tvId);
  log.info("Guest link ended");
  // So the TV takes its code down.
  void remote.sendTo(tvId, { action: "guests", link: null });
}

// ---- The guest's side

interface GuestSong { id: string; title: string; artist: string; album: string | null; cover: string | null; durationS: number | null }

const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’'`]/g, "");

// Every song that can play right now, with its words ready to search. Read again at most every
// half a minute, however many people are typing.
let songs: { at: number; list: (GuestSong & { titleWords: string; words: string })[] } | null = null;
function playable() {
  if (songs && now() - songs.at < 30_000) return songs.list;
  const rows = all<{ id: string; title: string; artist: string; album: string | null; cover: string | null; durationS: number | null }>(
    `SELECT t.id, t.title, t.artist_name AS artist, a.title AS album, a.cover, t.duration_s AS durationS
     FROM stars s JOIN tracks t ON t.id = s.track_id JOIN files f ON f.track_id = t.id LEFT JOIN albums a ON a.id = t.album_id
     WHERE s.removed_at IS NULL ORDER BY s.starred_at DESC`);
  songs = { at: now(), list: rows.map((r) => ({ ...r, titleWords: fold(r.title), words: fold(`${r.title} ${r.artist} ${r.album ?? ""}`) })) };
  return songs.list;
}

const plain = ({ id, title, artist, album, cover, durationS }: GuestSong): GuestSong => ({ id, title, artist, album, cover, durationS });

// Every word typed has to be there somewhere; songs whose title starts with it come first.
function search(q: string): GuestSong[] {
  const words = fold(q).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const whole = words.join(" ");
  const rank = (s: { titleWords: string }) => (s.titleWords.startsWith(whole) ? 0 : s.titleWords.includes(whole) ? 1 : 2);
  return playable().filter((s) => words.every((w) => s.words.includes(w)))
    .map((s) => ({ s, r: rank(s) })).sort((a, b) => a.r - b.r).slice(0, 40).map(({ s }) => plain(s));
}

// Something to pick from before typing: a random dozen, no two by the same artist.
function ideas(): GuestSong[] {
  const list = [...playable()];
  const out: GuestSong[] = [];
  const artists = new Set<string>();
  while (list.length && out.length < 12) {
    const i = Math.floor(Math.random() * list.length);
    const [s] = list.splice(i, 1);
    if (!s || artists.has(s.artist)) continue;
    artists.add(s.artist);
    out.push(plain(s));
  }
  return out;
}

const cleanName = (value: unknown) =>
  (typeof value === "string" ? value : "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 24).trim() || "A guest";

function find(c: Context): { link: Link; guest: Guest } | null {
  const id = getCookie(c, COOKIE);
  if (!id) return null;
  for (const link of links.values()) {
    const guest = link.guests.get(id);
    if (!guest) continue;
    if (link.expires <= now() || !deviceSignedIn(link.tvId)) { closeLink(link.tvId); return null; }
    guest.seen = now();
    return { link, guest };
  }
  return null;
}

// A generous limit on how often one guest can ask for each kind of thing, so a runaway page
// can't keep the server busy.
function tooMany(guest: Guest, kind: string, perMinute: number): boolean {
  const hit = guest.hits.get(kind);
  if (!hit || now() - hit.from > 60_000) { guest.hits.set(kind, { from: now(), n: 1 }); return false; }
  return ++hit.n > perMinute;
}

// Guests' songs still waiting on the TV. A song just sent counts until the TV has had time to
// say it's there.
function waiting(link: Link, state: remote.PlayerState | null) {
  const upNext = new Set((state?.upNext ?? []).filter((t) => t.by).map((t) => t.id));
  for (const [song, a] of link.added) if (!upNext.has(song) && now() - a.at > SETTLE) link.added.delete(song);
  return link.added;
}

function view(link: Link, guest: Guest) {
  const tv = remote.playerById(link.tvId);
  const state = tv?.state ?? null;
  const added = waiting(link, state);
  const song = (t: remote.RemoteTrack) => ({
    id: t.id, title: t.title, artist: t.artist, cover: t.cover, by: t.by ?? null, mine: Boolean(t.by) && added.get(t.id)?.guest === guest.id,
  });
  return {
    name: guest.name,
    connected: Boolean(tv),
    playing: state?.playing ?? false,
    track: state?.track && !state.preview ? song(state.track) : null,
    upNext: (state?.upNext ?? []).slice(0, 15).map(song),
    left: Math.max(0, EACH_WAITING - [...added.values()].filter((a) => a.guest === guest.id).length),
  };
}

const GONE = { error: "This link has ended. Scan the code on the TV again.", ended: true } as const;
const SLOW = { error: "That's a lot at once. Give it a minute." } as const;

export const guests = new Hono();

guests.use("*", bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: "Too big" }, 413) }));

guests.post("/join", async (c) => {
  const body = await c.req.json<{ token?: unknown; name?: unknown }>().catch(() => ({}) as { token?: unknown; name?: unknown });
  const link = [...links.values()].find((l) => l.token === body.token && l.expires > now());
  if (!link) return c.json(GONE, 410);
  if (!deviceSignedIn(link.tvId)) { closeLink(link.tvId); return c.json(GONE, 410); }
  // Scanning again keeps who you were, so your songs stay yours.
  const already = link.guests.get(getCookie(c, COOKIE) ?? "");
  if (already) {
    already.name = cleanName(body.name);
    already.seen = now();
    return c.json(view(link, already));
  }
  if (link.guests.size >= MAX_GUESTS) {
    const quietest = [...link.guests.values()].reduce((a, b) => (b.seen < a.seen ? b : a));
    link.guests.delete(quietest.id);
  }
  const guest: Guest = { id: randomBytes(24).toString("base64url"), name: cleanName(body.name), seen: now(), hits: new Map() };
  link.guests.set(guest.id, guest);
  setCookie(c, COOKIE, guest.id, {
    httpOnly: true, sameSite: "Strict", path: "/api/guest", secure: isHttps(c), maxAge: Math.ceil((link.expires - now()) / 1000),
  });
  return c.json(view(link, guest));
});

guests.get("/now", (c) => {
  const me = find(c);
  if (!me) return c.json(GONE, 410);
  if (tooMany(me.guest, "now", 90)) return c.json(SLOW, 429);
  return c.json(view(me.link, me.guest));
});

guests.get("/songs", (c) => {
  const me = find(c);
  if (!me) return c.json(GONE, 410);
  if (tooMany(me.guest, "songs", 120)) return c.json(SLOW, 429);
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  return c.json({ songs: q ? search(q) : ideas() });
});

guests.post("/songs/:id", async (c) => {
  const me = find(c);
  if (!me) return c.json(GONE, 410);
  if (tooMany(me.guest, "add", 30)) return c.json(SLOW, 429);
  const { link, guest } = me;
  const song = playable().find((s) => s.id === c.req.param("id"));
  if (!song) return c.json({ error: "That song isn't here to play" }, 404);
  const tv = remote.playerById(link.tvId);
  if (!tv) return c.json({ error: "The TV isn't connected right now" }, 409);
  // Lodestar in the background and quiet: nobody's listening, so leave the TV be.
  if (!tv.state?.playing && !tv.state?.onScreen) return c.json({ error: "Lodestar isn't playing on the TV right now" }, 409);
  if (tv.state.track?.id === song.id && !tv.state.preview) return c.json({ error: "That's playing right now" }, 409);
  const added = waiting(link, tv.state);
  if (added.has(song.id)) return c.json({ error: "Someone's already added that one" }, 409);
  if ([...added.values()].filter((a) => a.guest === guest.id).length >= EACH_WAITING)
    return c.json({ error: `You've got ${EACH_WAITING} songs waiting. Add more once one has played.` }, 409);
  if (added.size >= ALL_WAITING) return c.json({ error: "The queue's full for now. Try again in a song or two." }, 409);
  added.set(song.id, { guest: guest.id, at: now() });
  if (!(await remote.sendTo(link.tvId, { action: "guest-add", trackId: song.id, by: guest.name }))) {
    added.delete(song.id);
    return c.json({ error: "The TV isn't connected right now" }, 409);
  }
  return c.json(view(link, guest));
});

guests.delete("/songs/:id", async (c) => {
  const me = find(c);
  if (!me) return c.json(GONE, 410);
  if (tooMany(me.guest, "add", 30)) return c.json(SLOW, 429);
  const { link, guest } = me;
  const id = c.req.param("id");
  const added = waiting(link, remote.playerById(link.tvId)?.state ?? null);
  if (added.get(id)?.guest !== guest.id) return c.json({ error: "That one isn't yours to take out" }, 403);
  if (!(await remote.sendTo(link.tvId, { action: "guest-remove", trackId: id }))) return c.json({ error: "The TV isn't connected right now" }, 409);
  added.delete(id);
  return c.json(view(link, guest));
});

// Covers only, at the two sizes the page uses.
guests.get("/art/:hash{[0-9a-f]{32}}/:size{120|500}", async (c) => {
  const me = find(c);
  if (!me) return c.body(null, 404);
  if (tooMany(me.guest, "art", 600)) return c.body(null, 429);
  return await artwork("cover", c.req.param("hash"), c.req.param("size"));
});

// Scrobbling: sends what you listen to on to Last.fm and ListenBrainz. It runs on the server so
// every Lodestar player (website, phone app) scrobbles the same way.
import { createHash } from "node:crypto";
import { all, get, now, run } from "./db.ts";
import { requestJson } from "./http.ts";
import { log, message } from "./log.ts";

export interface Listen {
  artist: string;
  title: string;
  album: string | null;
  durationS: number | null;
  isrc: string | null;
  startedAt: number;          // seconds since 1970
}

interface ListenBrainzData { token: string; user: string }
interface LastfmData { apiKey: string; secret: string; sessionKey?: string; user?: string }

type Service = "listenbrainz" | "lastfm";

function load<T>(userId: number, service: Service): T | null {
  const row = get<{ data: string }>("SELECT data FROM integrations WHERE user_id = ? AND service = ?", userId, service);
  return row ? (JSON.parse(row.data) as T) : null;
}

function save(userId: number, service: Service, data: unknown) {
  run(`INSERT INTO integrations (user_id, service, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, service) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    userId, service, JSON.stringify(data), now());
}

export function disconnect(userId: number, service: Service) {
  run("DELETE FROM integrations WHERE user_id = ? AND service = ?", userId, service);
  run("DELETE FROM scrobble_queue WHERE user_id = ? AND service = ?", userId, service);
}

// What the settings page shows. Keys and tokens are never sent to the browser.
export function status(userId: number) {
  const lb = load<ListenBrainzData>(userId, "listenbrainz");
  const fm = load<LastfmData>(userId, "lastfm");
  const waiting = get<{ n: number }>("SELECT COUNT(*) AS n FROM scrobble_queue WHERE user_id = ?", userId)!.n;
  return {
    listenbrainz: lb ? { connected: true, user: lb.user } : { connected: false },
    lastfm: fm?.sessionKey ? { connected: true, user: fm.user } : { connected: false },
    waiting,
  };
}

// ---------- ListenBrainz: a personal token from listenbrainz.org/settings
const LB = "https://api.listenbrainz.org/1";

export async function connectListenBrainz(userId: number, token: string) {
  const check = await requestJson<{ valid: boolean; user_name?: string }>(`${LB}/validate-token`, "ListenBrainz", {
    headers: { Authorization: `Token ${token}` }, timeout: 15_000,
  }).catch(() => ({ valid: false }) as { valid: boolean; user_name?: string });
  if (!check.valid || !check.user_name) throw new Error("ListenBrainz didn't accept that token");
  save(userId, "listenbrainz", { token, user: check.user_name } satisfies ListenBrainzData);
  return check.user_name;
}

async function listenBrainz(data: ListenBrainzData, kind: "single" | "playing_now", listen: Listen) {
  const payload = {
    ...(kind === "single" ? { listened_at: listen.startedAt } : {}),
    track_metadata: {
      artist_name: listen.artist, track_name: listen.title, ...(listen.album ? { release_name: listen.album } : {}),
      additional_info: {
        submission_client: "Lodestar", media_player: "Lodestar",
        ...(listen.durationS ? { duration_ms: listen.durationS * 1000 } : {}), ...(listen.isrc ? { isrc: listen.isrc } : {}),
      },
    },
  };
  await requestJson(`${LB}/submit-listens`, "ListenBrainz", {
    method: "POST", timeout: 15_000,
    headers: { Authorization: `Token ${data.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ listen_type: kind, payload: [payload] }),
  });
}

// ---------- Last.fm: your own API key, then Last.fm's sign-in page hands back a session key
const FM = "https://ws.audioscrobbler.com/2.0/";

function signed(params: Record<string, string>, secret: string): URLSearchParams {
  const base = Object.keys(params).sort().map((k) => k + params[k]).join("");
  const sig = createHash("md5").update(base + secret, "utf8").digest("hex");
  return new URLSearchParams({ ...params, api_sig: sig, format: "json" });
}

async function lastfmCall<T>(params: Record<string, string>, secret: string): Promise<T> {
  const body = await requestJson<T & { error?: number; message?: string }>(FM, "Last.fm", {
    method: "POST", timeout: 15_000, body: signed(params, secret),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  if (body.error) throw new Error(`Last.fm: ${body.message ?? body.error}`);
  return body;
}

// Saves the API key and returns Last.fm's page where you allow Lodestar to scrobble.
export function startLastfm(userId: number, apiKey: string, secret: string, origin: string): string {
  if (!/^[a-f0-9]{32}$/i.test(apiKey) || !/^[a-f0-9]{32}$/i.test(secret))
    throw new Error("A Last.fm API key and secret are each 32 letters and numbers");
  save(userId, "lastfm", { apiKey, secret } satisfies LastfmData);
  const callback = `${origin}/api/scrobbling/lastfm/callback`;
  return `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(apiKey)}&cb=${encodeURIComponent(callback)}`;
}

export async function finishLastfm(userId: number, token: string): Promise<string> {
  const data = load<LastfmData>(userId, "lastfm");
  if (!data) throw new Error("Start connecting Last.fm from Settings first");
  const result = await lastfmCall<{ session: { name: string; key: string } }>(
    { method: "auth.getSession", api_key: data.apiKey, token }, data.secret);
  save(userId, "lastfm", { ...data, sessionKey: result.session.key, user: result.session.name } satisfies LastfmData);
  return result.session.name;
}

async function lastfm(data: LastfmData, kind: "single" | "playing_now", listen: Listen) {
  if (!data.sessionKey) return;
  const params: Record<string, string> = {
    method: kind === "single" ? "track.scrobble" : "track.updateNowPlaying",
    api_key: data.apiKey, sk: data.sessionKey, artist: listen.artist, track: listen.title,
    ...(listen.album ? { album: listen.album } : {}),
    ...(listen.durationS ? { duration: String(listen.durationS) } : {}),
    ...(kind === "single" ? { timestamp: String(listen.startedAt) } : {}),
  };
  await lastfmCall(params, data.secret);
}

// ---------- Sending
async function send(userId: number, service: Service, kind: "single" | "playing_now", listen: Listen) {
  if (service === "listenbrainz") {
    const data = load<ListenBrainzData>(userId, service);
    if (data) await listenBrainz(data, kind, listen);
  } else {
    const data = load<LastfmData>(userId, service);
    if (data) await lastfm(data, kind, listen);
  }
}

function connected(userId: number): Service[] {
  const s = status(userId);
  return [s.listenbrainz.connected && "listenbrainz", s.lastfm.connected && "lastfm"].filter(Boolean) as Service[];
}

export function nowPlaying(userId: number, listen: Listen) {
  for (const service of connected(userId))
    void send(userId, service, "playing_now", listen).catch((e) => log.warn(`Now playing to ${service}: ${message(e)}`));
}

export function scrobble(userId: number, listen: Listen) {
  for (const service of connected(userId)) {
    void send(userId, service, "single", listen).catch((e) => {
      log.warn(`Scrobble to ${service} failed, will retry: ${message(e)}`);
      run("INSERT INTO scrobble_queue (user_id, service, listen, tries, next_try_at, error) VALUES (?, ?, ?, 1, ?, ?)",
        userId, service, JSON.stringify(listen), now() + 5 * 60_000, message(e));
    });
  }
}

// Tries waiting scrobbles again: 5 minutes, then doubling, giving up after two weeks.
export async function retryWaiting() {
  const due = all<{ id: number; user_id: number; service: Service; listen: string; tries: number }>(
    "SELECT id, user_id, service, listen, tries FROM scrobble_queue WHERE next_try_at <= ? ORDER BY id LIMIT 50", now());
  for (const row of due) {
    const listen = JSON.parse(row.listen) as Listen;
    try {
      await send(row.user_id, row.service, "single", listen);
      run("DELETE FROM scrobble_queue WHERE id = ?", row.id);
    } catch (e) {
      if (Date.now() / 1000 - listen.startedAt > 14 * 24 * 3600) run("DELETE FROM scrobble_queue WHERE id = ?", row.id);
      else run("UPDATE scrobble_queue SET tries = tries + 1, next_try_at = ?, error = ? WHERE id = ?",
        now() + Math.min(24 * 3600_000, 5 * 60_000 * 2 ** row.tries), message(e), row.id);
    }
  }
}

// The accounts already connected for scrobbling, so importing their history needs no typing.
// Server side only: keys and tokens stay here.
export function historyAccounts(userId: number) {
  const lb = load<ListenBrainzData>(userId, "listenbrainz");
  const fm = load<LastfmData>(userId, "lastfm");
  return {
    listenbrainz: lb ? { user: lb.user, token: lb.token } : null,
    lastfm: fm?.apiKey ? { user: fm.user ?? null, apiKey: fm.apiKey } : null,
  };
}

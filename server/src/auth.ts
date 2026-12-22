// Accounts, sign-in and sessions for the website, plus the token the app and scripts use.
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { config } from "./config.ts";
import { all, get, now, run, type UserRow } from "./db.ts";

const COOKIE = "lodestar_session";
const SESSION_DAYS = 180;
const DAY = 24 * 3600 * 1000;

const sha256 = (text: string) => createHash("sha256").update(text).digest();

// Compares hashes so neither the length nor the content of a secret leaks through timing.
export function same(given: string | undefined, secret: string): boolean {
  if (!given) return false;
  return timingSafeEqual(sha256(given), sha256(secret));
}

// ---- Passwords: scrypt at 32 MiB per check (N=2^15, r=8, p=3), which fits the small container.
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function scrypt(password: string, salt: Buffer, length: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCallback(password.normalize("NFKC"), salt, length, options, (error, key) => (error ? reject(error) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem });
  return timingSafeEqual(actual, expected);
}

// Checked against when the username doesn't exist, so a wrong name takes as long as a wrong password.
const decoy = hashPassword(randomBytes(16).toString("hex"));

export async function checkSignIn(username: string, password: string): Promise<UserRow | null> {
  const user = get<UserRow>("SELECT * FROM users WHERE username = ?", username.trim());
  const ok = await passwordMatches(password, user?.password_hash ?? (await decoy));
  return user && ok ? user : null;
}

// ---- Accounts
export const userCount = () => get<{ n: number }>("SELECT COUNT(*) AS n FROM users")!.n;

export function checkNewAccount(input: { name?: unknown; username?: unknown; password?: unknown }): string | null {
  const name = String(input.name ?? "").trim();
  const username = String(input.username ?? "").trim();
  const password = String(input.password ?? "");
  if (!name || name.length > 40) return "Tell us your name (up to 40 characters).";
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) return "Usernames are 3 to 32 letters, numbers, dots, dashes or underscores.";
  if (password.length < 10) return "Use at least 10 characters for your password.";
  if (password.length > 200) return "That password is too long.";
  return null;
}

// Only ever creates the first account: once one exists, sign-up is closed.
export async function createFirstAccount(name: string, username: string, password: string): Promise<UserRow | null> {
  const hash = await hashPassword(password);
  const result = run(
    `INSERT INTO users (username, name, password_hash, created_at)
     SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
    username.trim(), name.trim(), hash, now());
  if (!result.changes) return null;
  return get<UserRow>("SELECT * FROM users WHERE id = ?", Number(result.lastInsertRowid)) ?? null;
}

export const publicUser = (u: UserRow) => ({ name: u.name, username: u.username });

// ---- Wrong-password limits: ten per address in a quarter of an hour, and two hundred overall,
// so someone hammering the public address can't lock you out from home.
const WINDOW = 15 * 60 * 1000;
const failures = new Map<string, number[]>();

export function clientAddress(c: Context): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  // NPM sets X-Real-IP to the visitor's address; without the proxy, use the connection's.
  return c.req.header("x-real-ip") || incoming?.socket?.remoteAddress || "unknown";
}

function recent(key: string): number[] {
  const cutoff = now() - WINDOW;
  const list = (failures.get(key) ?? []).filter((t) => t >= cutoff);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

export function signInLocked(address: string): boolean {
  return recent(address).length >= 10 || recent("*").length >= 200;
}

export function noteFailure(address: string) {
  for (const key of [address, "*"]) failures.set(key, [...recent(key), now()]);
}

// ---- Sessions
export const isHttps = (c: Context) =>
  c.req.header("x-forwarded-proto") === "https" || new URL(c.req.url).protocol === "https:";

export function startSession(c: Context, userId: number) {
  const value = randomBytes(32).toString("base64url");
  run("INSERT INTO sessions (id_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)",
    sha256(value).toString("hex"), userId, now(), now());
  run("DELETE FROM sessions WHERE last_seen < ?", now() - SESSION_DAYS * DAY);
  setCookie(c, COOKIE, value, {
    httpOnly: true, sameSite: "Lax", path: "/", secure: isHttps(c), maxAge: SESSION_DAYS * 24 * 3600,
  });
}

// A sign-in for another device, made by someone already signed in (the phone approving a TV).
// Nothing is set on this request: the new session's value goes back to the caller to hand over.
export function startDeviceSession(userId: number, device: string): string {
  const value = randomBytes(32).toString("base64url");
  run("INSERT INTO sessions (id_hash, user_id, created_at, last_seen, device) VALUES (?, ?, ?, ?, ?)",
    sha256(value).toString("hex"), userId, now(), now(), device);
  return value;
}

export const SESSION_COOKIE = COOKIE;
export const SESSION_MAX_AGE_DAYS = SESSION_DAYS;

// Devices signed in from the phone. The id is the start of the session's hash: enough to pick it
// out, and useless for signing in.
export function listDevices(userId: number) {
  return all<{ id_hash: string; device: string; created_at: number; last_seen: number }>(
    "SELECT id_hash, device, created_at, last_seen FROM sessions WHERE user_id = ? AND device IS NOT NULL AND last_seen >= ? ORDER BY created_at DESC",
    userId, now() - SESSION_DAYS * DAY,
  ).map((r) => ({ id: r.id_hash.slice(0, 16), name: r.device, createdAt: r.created_at, lastSeen: r.last_seen }));
}

export function endDevice(userId: number, id: string): boolean {
  if (!/^[0-9a-f]{16}$/.test(id)) return false;
  return Number(run("DELETE FROM sessions WHERE user_id = ? AND device IS NOT NULL AND substr(id_hash, 1, 16) = ?", userId, id).changes) > 0;
}

// Whether the device with this id (see sessionDevice) is still signed in.
export function deviceSignedIn(id: string): boolean {
  if (!/^[0-9a-f]{16}$/.test(id)) return false;
  return get("SELECT 1 FROM sessions WHERE substr(id_hash, 1, 16) = ? AND last_seen >= ?", id, now() - SESSION_DAYS * DAY) !== undefined;
}

export function endSession(c: Context) {
  const value = getCookie(c, COOKIE);
  if (value) run("DELETE FROM sessions WHERE id_hash = ?", sha256(value).toString("hex"));
  deleteCookie(c, COOKIE, { path: "/" });
}

// Which sign-in a request comes from, as the devices list names it (the start of its hash), and
// the device name it was made for, if any.
export function sessionDevice(c: Context): { id: string; name: string | null } | null {
  const value = getCookie(c, COOKIE);
  if (!value) return null;
  const hash = sha256(value).toString("hex");
  const row = get<{ device: string | null }>("SELECT device FROM sessions WHERE id_hash = ?", hash);
  return row ? { id: hash.slice(0, 16), name: row.device } : null;
}

export function sessionUser(c: Context): UserRow | null {
  const value = getCookie(c, COOKIE);
  if (!value) return null;
  const hash = sha256(value).toString("hex");
  const row = get<{ last_seen: number; user_id: number }>("SELECT last_seen, user_id FROM sessions WHERE id_hash = ?", hash);
  if (!row || row.last_seen < now() - SESSION_DAYS * DAY) return null;
  // Sliding expiry, written at most hourly.
  if (now() - row.last_seen > 3600 * 1000) run("UPDATE sessions SET last_seen = ? WHERE id_hash = ?", now(), hash);
  return get<UserRow>("SELECT * FROM users WHERE id = ?", row.user_id) ?? null;
}

export function signedIn(c: Context): boolean {
  const bearer = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  return (config.token !== "" && same(bearer ?? c.req.query("token"), config.token)) || sessionUser(c) !== null;
}

export function firstUser(): UserRow | null {
  return get<UserRow>("SELECT * FROM users ORDER BY id LIMIT 1") ?? null;
}

// Whose listens these are: the signed-in person, or the account owner for token callers (the app).
export function actingUser(c: Context): UserRow | null {
  return sessionUser(c) ?? firstUser();
}

export async function changePassword(user: UserRow, current: string, next: string): Promise<string | null> {
  if (!(await passwordMatches(current, user.password_hash))) return "Your current password isn't right";
  if (next.length < 10) return "Use at least 10 characters for your new password.";
  if (next.length > 200) return "That password is too long.";
  run("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(next), user.id);
  return null;
}

// Signs out every other browser and device, keeping this one.
export function endOtherSessions(c: Context, userId: number): number {
  const value = getCookie(c, COOKIE);
  const keep = value ? sha256(value).toString("hex") : "";
  return Number(run("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?", userId, keep).changes);
}

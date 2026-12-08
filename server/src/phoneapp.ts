// The Android app's own downloads. Each release from GitHub is copied into <data>/app as
// lodestar.apk with latest.json beside it (scripts/publish-apk.sh does that), and the app
// asks /api/app/latest whether there's something newer than what it's running.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { Context } from "hono";
import { config } from "./config.ts";

export interface AppRelease { versionCode: number; versionName: string; size: number; sha256: string; at: number; notes?: string; changes?: { version: string; items: string[] }[] }

const dir = () => path.join(config.dataDir, "app");

export async function latestApp(): Promise<AppRelease | null> {
  try {
    const info = JSON.parse(await readFile(path.join(dir(), "latest.json"), "utf8")) as AppRelease;
    return Number.isInteger(info.versionCode) && typeof info.versionName === "string" ? info : null;
  } catch {
    return null;
  }
}

// Download links for the QR code in Settings: a phone that scans it isn't signed in, so the
// link itself is the permission. Each lasts 30 minutes, lives only in memory (a restart
// cancels them all), and can be used more than once so a browser can retry or resume.
const LINK_LIFE = 30 * 60_000;
const links = new Map<string, number>();

export function newDownloadLink(): { token: string; expires: number } {
  const now = Date.now();
  for (const [token, expires] of links) if (expires <= now) links.delete(token);
  if (links.size >= 50) links.delete(links.keys().next().value as string);
  const token = randomBytes(24).toString("base64url");
  const expires = now + LINK_LIFE;
  links.set(token, expires);
  return { token, expires };
}

export function linkWorks(token: string): boolean {
  const expires = links.get(token);
  return expires !== undefined && expires > Date.now();
}

// What a phone sees when the link has run out: a plain page, not JSON.
export function expiredPage(c: Context): Response {
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lodestar</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0D14;color:#EDEFF5;font:16px/1.5 system-ui,sans-serif;padding:24px;box-sizing:border-box}main{max-width:360px}h1{font-size:24px;margin:0 0 8px;letter-spacing:-.02em}p{margin:0;color:#9198AC}</style></head>
<body><main><h1>This link has run out</h1><p>Download links last 30 minutes. On your computer, open Lodestar's Settings, then App, and show a new code.</p></main></body></html>`, 410);
}

export async function sendApk(c: Context): Promise<Response> {
  const info = await latestApp();
  const file = path.join(dir(), "lodestar.apk");
  const size = info ? await stat(file).then((s) => s.size).catch(() => null) : null;
  if (!info || size === null) return c.json({ error: "The phone app isn't available yet" }, 404);
  const name = `Lodestar-${info.versionName.replace(/[^0-9A-Za-z.-]/g, "")}.apk`;
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-cache",
    },
  });
}

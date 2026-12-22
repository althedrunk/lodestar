import type { Quality } from "./api.ts";

export function duration(seconds: number | null | undefined): string {
  if (!seconds && seconds !== 0) return "";
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

export function longDuration(seconds: number | null | undefined): string {
  if (!seconds) return "";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

// Why a search came up empty. Older searches stored more technical wording.
export const friendlyNote = (note: string | null) => !note || /indexers/.test(note) ? "Nothing found yet" : note;

// "in 20 min" or "in about 7 h", for when Lodestar next looks.
export function untilText(at: number) {
  const minutes = Math.max(1, Math.round((at - Date.now()) / 60000));
  return minutes < 60 ? `in ${minutes} min` : `in about ${Math.round(minutes / 60)} h`;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Deezer serves covers at any square size; pick one to suit where it's shown.
export function coverAt(url: string | null | undefined, size: 56 | 120 | 250 | 500 | 1000): string | null {
  if (!url) return null;
  // Deezer images go through Lodestar's own server (see /api/art), so blockers can't hide them.
  const deezer = url.match(/dzcdn\.net\/images\/(cover|artist)\/([0-9a-f]{32})\//);
  if (deezer) return `/api/art/${deezer[1]}/${deezer[2]}/${size}`;
  return url.replace(/\/\d+x\d+-/, `/${size}x${size}-`);
}

// Better than CD: 24-bit, or a higher sample rate.
export const isHires = (q: Quality | null | undefined) => (q?.bitDepth ?? 16) > 16 || (q?.sampleRate ?? 44100) > 48000;

export function qualityLabel(q: Quality | null | undefined): { short: string; long: string } | null {
  if (!q?.format) return null;
  if (q.format === "flac" || q.format === "alac") {
    const depth = q.bitDepth ? `${q.bitDepth}-bit` : "";
    const rate = q.sampleRate ? `${+(q.sampleRate / 1000).toFixed(1)} kHz` : "";
    return { short: isHires(q) ? "Hi-Res" : "Lossless", long: [q.format.toUpperCase(), depth, rate].filter(Boolean).join(" · ") };
  }
  const kbps = q.bitrate ? `${Math.round(q.bitrate > 2000 ? q.bitrate / 1000 : q.bitrate)} kbps` : "";
  return { short: q.format.toUpperCase(), long: [q.format.toUpperCase(), kbps].filter(Boolean).join(" · ") };
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return "Good evening";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export function ago(ms: number) {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

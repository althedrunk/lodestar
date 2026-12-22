// Preferences kept on this device: look, text size, layout, page animations, EQ, even volume and visualiser. (Headphones and screens
// differ between devices, so these aren't synced.)
import { useSyncExternalStore } from "react";

export type ThemeChoice = "night" | "day" | "system";
export const ACCENTS = [
  { key: "polar", name: "Polar blue", night: "#8CC8FF", day: "#1F6FC4" },
  { key: "lavender", name: "Lavender", night: "#B9A4FF", day: "#6A4FD8" },
  { key: "rose", name: "Rose", night: "#FF8FB1", day: "#C2386A" },
  { key: "champagne", name: "Champagne", night: "#E8C27A", day: "#946812" },
  { key: "aurora", name: "Aurora", night: "#6FE3D2", day: "#0E8577" },
  { key: "starlight", name: "Starlight", night: "#EDEFF5", day: "#0E1322" },
] as const;
export type AccentKey = (typeof ACCENTS)[number]["key"];

export const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass boost": [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  Warm: [3, 3, 2, 1, 0, -1, -1, 0, 1, 1],
  Vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
  Bright: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Loudness: [5, 4, 2, 0, -1, 0, 1, 3, 4, 4],
  "Late night": [-3, -2, -1, 0, 1, 1, 0, -1, -2, -3],
};

// How big the words are, and how much room everything takes. styles.css does the work.
export type TextSize = "normal" | "small" | "smaller";
export type PageLayout = "comfortable" | "compact";

export type VisualiserChoice = "aurora" | "spectrum" | "halo" | "off";

export interface Prefs {
  theme: ThemeChoice;
  accent: AccentKey;
  tint: boolean;
  animations: boolean;
  text: TextSize;
  layout: PageLayout;
  eq: { on: boolean; preset: string; gains: number[] };
  level: boolean;   // even volume: every song at the same loudness
  visualiser: VisualiserChoice;
  sidebar: "full" | "mini";
  lyrics: boolean;  // lyrics in the full-screen player, on until you turn them off (and the other way round)
}

const KEY = "lodestar.prefs";
const DEFAULTS: Prefs = {
  theme: "night", accent: "polar", tint: false, animations: true, text: "normal", layout: "comfortable",
  eq: { on: false, preset: "Flat", gains: [...PRESETS.Flat] }, level: true, visualiser: "aurora", sidebar: "full", lyrics: false,
};

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    const prefs = { ...DEFAULTS, ...saved, eq: { ...DEFAULTS.eq, ...(saved.eq ?? {}) } };
    // Motion used to be a setting; Lodestar now always animates.
    delete (prefs as Partial<Prefs> & { motion?: unknown }).motion;
    if (!ACCENTS.some((a) => a.key === prefs.accent)) prefs.accent = "polar";
    if (prefs.eq.gains.length !== BANDS.length) prefs.eq.gains = [...PRESETS.Flat];
    if (!["aurora", "spectrum", "halo", "off"].includes(prefs.visualiser)) prefs.visualiser = "aurora";
    if (!["normal", "small", "smaller"].includes(prefs.text)) prefs.text = "normal";
    if (!["comfortable", "compact"].includes(prefs.layout)) prefs.layout = "comfortable";
    return prefs;
  } catch {
    return DEFAULTS;
  }
}

let prefs = load();
const listeners = new Set<() => void>();

const lightQuery = matchMedia("(prefers-color-scheme: light)");

export const resolvedTheme = (p = prefs) => (p.theme === "system" ? (lightQuery.matches ? "day" : "night") : p.theme);

// Puts the choices on <html>, where the stylesheet picks them up. index.html does the same
// before the page draws, so there's no flash of the wrong theme.
export function apply() {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  root.dataset.accent = prefs.accent;
  root.dataset.tint = prefs.tint ? "on" : "off";
  root.dataset.animations = prefs.animations ? "on" : "off";
  root.dataset.sidebar = prefs.sidebar;
  root.dataset.text = prefs.text;
  root.dataset.layout = prefs.layout;
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg.startsWith("#") ? bg : resolvedTheme() === "day" ? "#F3F5F9" : "#0B0D14");
}

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  apply();
  listeners.forEach((listener) => listener());
}

export const getPrefs = () => prefs;

export function usePrefs(): Prefs {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => prefs);
}

lightQuery.addEventListener("change", () => { apply(); listeners.forEach((l) => l()); });

// Line icons drawn for Lodestar, plus the four-point star that is its mark.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const line = (size: number, rest: SVGProps<SVGSVGElement>) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, ...rest,
});
const solid = (size: number, rest: SVGProps<SVGSVGElement>) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": true, ...rest,
});

export const STAR_PATH = "M12 1l2.2 8.8L23 12l-8.8 2.2L12 23l-2.2-8.8L1 12l8.8-2.2z";

export const Home = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M4 10l8-6 8 6v10h-5v-6H9v6H4z" /></svg>;
export const Search = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>;
export const Library = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M5 4v16M10 4v16M14.5 4.5l5 15" /></svg>;
export const Lyrics = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M4 6h16M4 11h12M4 16h8M20 18v-8" /><circle cx="17.5" cy="18" r="2.5" /></svg>;
export const Back = ({ size = 18, ...r }: P) => <svg {...line(size, { strokeWidth: 2, ...r })}><path d="M15 5l-7 7 7 7" /></svg>;
export const Forward = ({ size = 18, ...r }: P) => <svg {...line(size, { strokeWidth: 2, ...r })}><path d="M9 5l7 7-7 7" /></svg>;
export const Shuffle = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><path d="M16 4h4v4M4 20L20 4M20 16v4h-4M15 15l5 5M4 4l5 5" /></svg>;
export const Repeat = ({ size = 18, one = false, ...r }: P & { one?: boolean }) => (
  <svg {...line(size, r)}>
    <path d="M17 3l3 3-3 3M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 01-3 3H4" />
    {one && <path d="M11.5 10.5l1-0.5v4.5" strokeWidth={1.6} />}
  </svg>
);
export const Volume = ({ size = 18, muted = false, ...r }: P & { muted?: boolean }) => (
  <svg {...line(size, r)}>
    <path d="M4 9v6h4l5 4V5L8 9z" />
    {muted ? <path d="M17 9.5l4 5M21 9.5l-4 5" /> : <path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" />}
  </svg>
);
export const Play = ({ size = 18, ...r }: P) => <svg {...solid(size, r)}><path d="M7 4.5v15l12.5-7.5z" /></svg>;
export const Pause = ({ size = 18, ...r }: P) => <svg {...solid(size, r)}><rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" /></svg>;
export const Prev = ({ size = 20, ...r }: P) => <svg {...solid(size, r)}><path d="M19 5v14L9 12z" /><rect x="5" y="5" width="2" height="14" rx="1" /></svg>;
export const Next = ({ size = 20, ...r }: P) => <svg {...solid(size, r)}><path d="M5 5v14l10-7z" /><rect x="17" y="5" width="2" height="14" rx="1" /></svg>;
export const Star = ({ size = 18, filled = false, ...r }: P & { filled?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden {...r}>
    <path d={STAR_PATH} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" />
  </svg>
);
export const Bars = ({ size = 16, animate = true }: { size?: number; animate?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={animate ? "bars live" : "bars"} role="img" aria-label="Playing">
    <path d="M5 20v-8" /><path d="M10 20V5" /><path d="M15 20V9" /><path d="M20 20v-6" />
  </svg>
);
export const Mark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <path d={STAR_PATH} fill="var(--star)" />
    <circle cx="12" cy="12" r="1.6" fill="var(--accent)" />
  </svg>
);
export const Sliders = ({ size = 18, ...r }: P) => (
  <svg {...line(size, r)}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
);
export const Gear = ({ size = 20, ...r }: P) => (
  <svg {...line(size, r)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z" /></svg>
);
export const Expand = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>;
export const Panel = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" /></svg>;
export const Activity = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><path d="M3 12h4l2.5-6 5 12 2.5-6h4" /></svg>;
export const Layers = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8z" /><path d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" /></svg>;
export const Tick = ({ size = 14, ...r }: P) => <svg {...line(size, { strokeWidth: 2.6, ...r })}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const Chart = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M4 20h16" /><path d="M7 16v-4M11 16V7M15 16v-6M19 16V4" /></svg>;
export const Clock = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
export const Inbox = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M4 13.5l2.2-7.1A2 2 0 018.1 5h7.8a2 2 0 011.9 1.4l2.2 7.1V18a2 2 0 01-2 2H6a2 2 0 01-2-2z" /><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" /><path d="M12 3v7M9.5 7.5L12 10l2.5-2.5" /></svg>;
export const Compass = ({ size = 20, ...r }: P) => (
  <svg {...line(size, r)}><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2l-1.6 4-4 1.6 1.6-4z" /></svg>
);
export const Grip = ({ size = 18, ...r }: P) => (
  <svg {...solid(size, r)}>{[7, 12, 17].flatMap((y) => [9, 15].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" />))}</svg>
);
export const AddTo = ({ size = 18, ...r }: P) => <svg {...line(size, r)}><path d="M4 6h13M4 11h13M4 16h7M17.5 14v7M14 17.5h7" /></svg>;
export const Playlist = ({ size = 20, ...r }: P) => <svg {...line(size, r)}><path d="M4 6h16M4 11h10M4 16h7" /><circle cx="15.5" cy="17.5" r="2.5" /><path d="M18 17.5V10l3 1" /></svg>;
export const Plus = ({ size = 18, ...r }: P) => <svg {...line(size, { strokeWidth: 2, ...r })}><path d="M12 5v14M5 12h14" /></svg>;
export const Close = ({ size = 18, ...r }: P) => <svg {...line(size, { strokeWidth: 2, ...r })}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg>;

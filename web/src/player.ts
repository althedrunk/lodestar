// The player: one audio element for the whole site, a queue, shuffle and repeat, and the
// phone's lock-screen controls through the Media Session API. 30-second previews of songs
// you don't have play here too, so they sound like everything else (volume, EQ) and show in
// the bar; when one ends, the bar goes back to your song where you left it.
import { useSyncExternalStore } from "react";
import { api, type Track } from "./api.ts";
import { coverAt } from "./format.ts";
import { toast } from "./toast.ts";
import { audio } from "./media.ts";
import { setSongGain, setUserVolume, wakeAudio } from "./audiofx.ts";

export type Repeat = "off" | "all" | "one";

export interface PlayerState {
  queue: Track[];       // playable songs in their listed order
  order: number[];      // the order they play in (shuffled or not), as queue positions
  pos: number;          // where we are in `order`
  playing: boolean;
  loading: boolean;
  time: number;
  duration: number;
  shuffle: boolean;
  repeat: Repeat;
  volume: number;
  muted: boolean;
  preview: Track | null; // a 30-second preview playing in place of the queue
}

// A song offered as a preview: enough to show it in the bar.
export interface PreviewSong {
  id: string; title: string; artist: string; artistId?: string | null;
  albumId?: string | null; albumTitle?: string | null; cover: string | null;
}


function stored(key: string, fallback: number): number {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && localStorage.getItem(key) !== null ? value : fallback;
  } catch {
    return fallback;
  }
}

let state: PlayerState = {
  queue: [], order: [], pos: 0, playing: false, loading: false, time: 0, duration: 0,
  shuffle: false, repeat: "off", volume: stored("lodestar.volume", 0.8), muted: false, preview: null,
};
setUserVolume(state.volume);

const listeners = new Set<() => void>();
function set(patch: Partial<PlayerState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function usePlayer<T>(select: (s: PlayerState) => T): T {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => select(state));
}

// What the bar shows: a preview while one is on, otherwise your song.
export const currentOf = (s: PlayerState): Track | null => s.preview ?? s.queue[s.order[s.pos]] ?? null;
export const currentId = (s: PlayerState) => currentOf(s)?.id ?? null;

function shuffled(items: number[]): number[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function arrange(length: number, first: number, shuffle: boolean): { order: number[]; pos: number } {
  const all = [...Array(length).keys()];
  if (!shuffle) return { order: all, pos: first };
  return { order: [first, ...shuffled(all.filter((i) => i !== first))], pos: 0 };
}

let reported = false;
let announced = false;
let startedAt = 0;

function load(pos: number, autoplay = true) {
  const track = state.queue[state.order[pos]];
  if (!track) return;
  held = null;
  if (state.preview) set({ preview: null });
  reported = false;
  announced = false;
  startedAt = Math.floor(Date.now() / 1000);
  if (autoplay) wakeAudio();
  set({ pos, time: 0, duration: track.durationS ?? 0, loading: autoplay, playing: autoplay });
  setSongGain(track.gain ?? null);
  audio.src = api.streamUrl(track.id);
  if (autoplay) audio.play().catch(playFailed);
  showOnLockScreen(track);
}

function playFailed(error: unknown) {
  // Autoplay rules and fast skipping both raise AbortError; those aren't worth a message.
  if ((error as Error)?.name === "AbortError") return;
  set({ playing: false, loading: false });
  // A source that won't load also fires the audio "error" event, which names the song: one message is enough.
  const name = (error as Error)?.name;
  if (name !== "NotAllowedError" && name !== "NotSupportedError" && !audio.error) toast("Couldn't start that song");
}

export function playTracks(tracks: Track[], startId?: string, options: { shuffle?: boolean } = {}) {
  const playable = tracks.filter((t) => t.state === "ready");
  if (!playable.length) {
    toast("None of these songs are ready to play yet");
    return;
  }
  const start = Math.max(0, startId ? playable.findIndex((t) => t.id === startId) : 0);
  const shuffle = options.shuffle ?? state.shuffle;
  const first = startId ? start : shuffle ? Math.floor(Math.random() * playable.length) : 0;
  const { order, pos } = arrange(playable.length, first, shuffle);
  state = { ...state, queue: playable, order, shuffle };
  load(pos);
}

// How far into your song you were when a preview took over the bar (null: nothing was queued).
let held: { time: number } | null = null;

export function playPreview(song: PreviewSong) {
  if (state.preview?.id === song.id) { toggle(); return; }
  if (!state.preview) held = state.queue.length ? { time: audio.currentTime || state.time } : null;
  const track: Track = {
    id: song.id, title: song.title, artist: song.artist, artistId: song.artistId ?? null, disc: 1, number: 1,
    durationS: 30, albumId: song.albumId ?? "", album: song.albumTitle ?? undefined, albumTrackCount: null,
    cover: song.cover, starred: false, starredAt: null, state: null, quality: null,
  };
  wakeAudio();
  set({ preview: track, time: 0, duration: 30, loading: true, playing: true });
  // Previews aren't measured: they play at the level typical of your own songs.
  setSongGain(typicalGain());
  audio.src = `/api/preview/${encodeURIComponent(song.id)}`;
  audio.play().catch(playFailed);
  showOnLockScreen(track);
}

// Back to your song, where it was, paused; or, when the preview was all there was, an empty bar.
export function endPreview(resume = false) {
  if (!state.preview) return;
  const back = held;
  held = null;
  const main = back ? state.queue[state.order[state.pos]] : null;
  if (!back || !main) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    set({ preview: null, playing: false, loading: false, time: 0, duration: 0 });
    return;
  }
  set({ preview: null, time: back.time, duration: main.durationS ?? 0, playing: resume, loading: resume });
  setSongGain(main.gain ?? null);
  audio.src = api.streamUrl(main.id);
  audio.currentTime = back.time;
  if (resume) audio.play().catch(playFailed);
  showOnLockScreen(main);
}

export function toggle() {
  if (!audio.src) return;
  wakeAudio();
  if (audio.paused) audio.play().catch(playFailed);
  else audio.pause();
}

export function next(auto = false) {
  // Skipping a preview goes back to your song and carries on with it.
  if (state.preview) { endPreview(true); return; }
  const { pos, order, repeat } = state;
  if (!order.length) return;
  if (auto && repeat === "one") {
    audio.currentTime = 0;
    audio.play().catch(playFailed);
  } else if (pos + 1 < order.length) {
    load(pos + 1);
  } else if (repeat === "all") {
    load(0);
  } else {
    load(0, false);
  }
}

export function jumpTo(pos: number) {
  if (pos >= 0 && pos < state.order.length) load(pos);
}

export function previous() {
  if (state.preview || audio.currentTime > 3 || state.pos === 0) {
    seek(0);
    return;
  }
  load(state.pos - 1);
}

export function seek(seconds: number) {
  if (!audio.src) return;
  audio.currentTime = seconds;
  set({ time: seconds });
}

export function setVolume(volume: number) {
  const v = Math.min(1, Math.max(0, volume));
  setUserVolume(v);
  audio.muted = false;
  set({ volume: v, muted: false });
  try { localStorage.setItem("lodestar.volume", String(v)); } catch { /* private mode */ }
}

// The middle of the gains in your queue, for songs Lodestar hasn't measured (previews).
function typicalGain(): number | null {
  const gains = state.queue.map((t) => t.gain).filter((g): g is number => typeof g === "number").sort((a, b) => a - b);
  return gains.length ? gains[Math.floor(gains.length / 2)]! : null;
}

export function toggleMute() {
  audio.muted = !audio.muted;
  set({ muted: audio.muted });
}

export function toggleShuffle() {
  const at = state.order[state.pos] ?? 0;
  const shuffle = !state.shuffle;
  const { order, pos } = state.queue.length ? arrange(state.queue.length, at, shuffle) : { order: [], pos: 0 };
  set({ shuffle, order, pos });
}

export function cycleRepeat() {
  set({ repeat: state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off" });
}

audio.addEventListener("play", () => set({ playing: true }));
audio.addEventListener("pause", () => set({ playing: false, loading: false }));
audio.addEventListener("waiting", () => set({ loading: true }));
audio.addEventListener("playing", () => {
  set({ loading: false, playing: true });
  const track = currentOf(state);
  if (track && !state.preview && !announced) {
    announced = true;
    void api.nowPlaying(track.id).catch(() => {});
  }
});
audio.addEventListener("durationchange", () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) set({ duration: audio.duration });
});
audio.addEventListener("ended", () => (state.preview ? endPreview() : next(true)));
audio.addEventListener("error", () => {
  if (!audio.src) return;
  if (state.preview) {
    toast("No preview for this song");
    endPreview();
    return;
  }
  const track = currentOf(state);
  set({ playing: false, loading: false });
  toast(track ? `Couldn't play ${track.title}` : "Couldn't play that song");
});
audio.addEventListener("timeupdate", () => {
  const time = audio.currentTime;
  if (Math.floor(time) !== Math.floor(state.time)) set({ time });
  const track = currentOf(state);
  const length = state.duration || track?.durationS || 0;
  // Last.fm's rule for a listen: the song is over 30 seconds and has played half way or for four minutes.
  if (track && !state.preview && !reported && length > 30 && time >= Math.min(length / 2, 240)) {
    reported = true;
    void api.played(track.id, startedAt).catch(() => { reported = false; });
  }
  updatePosition();
});

const session = "mediaSession" in navigator ? navigator.mediaSession : null;

function showOnLockScreen(track: Track) {
  if (!session) return;
  const art = coverAt(track.cover, 500);
  session.metadata = new MediaMetadata({
    title: track.title, artist: track.artist, album: track.album ?? "",
    artwork: art ? [{ src: art, sizes: "500x500", type: "image/jpeg" }] : [],
  });
}

let lastPositionUpdate = 0;
function updatePosition() {
  if (!session?.setPositionState || !Number.isFinite(audio.duration)) return;
  if (Date.now() - lastPositionUpdate < 5000) return;
  lastPositionUpdate = Date.now();
  try {
    session.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 });
  } catch { /* some browsers reject odd values */ }
}

if (session) {
  const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ["play", () => { wakeAudio(); void audio.play().catch(playFailed); }],
    ["pause", () => audio.pause()],
    ["previoustrack", () => previous()],
    ["nexttrack", () => next()],
    ["seekto", (details) => { if (details.seekTime !== undefined) seek(details.seekTime); }],
  ];
  for (const [action, handler] of handlers) {
    try { session.setActionHandler(action, handler); } catch { /* not supported here */ }
  }
}

// Space bar plays and pauses, unless you're typing or on a button.
window.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, button, a, [contenteditable=true]")) return;
  event.preventDefault();
  toggle();
});

// Playlists, shared by every page like your stars are. Changes show at once and go to the server
// one after another, in the order you made them; when the last is in, the list is read again.
import { useSyncExternalStore } from "react";
import { api, type Playlist, type Track } from "./api.ts";
import type { Library } from "./library.ts";
import { toast } from "./toast.ts";

export interface Playlists {
  loaded: boolean; playlists: Playlist[];
  // Songs waiting for you to choose a playlist (the Add to a playlist box), or a name to be given.
  asking: { tracks: Track[]; title: string } | null;
  naming: { id: number | null; name: string } | null;
}

let state: Playlists = { loaded: false, playlists: [], asking: null, naming: null };
const listeners = new Set<() => void>();
function set(patch: Partial<Playlists>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function usePlaylists(): Playlists {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => state);
}

let waiting = 0;
let line: Promise<unknown> = Promise.resolve();

export async function refreshPlaylists(): Promise<void> {
  const fresh = await api.playlists();
  // Something changed while this was on its way: that change reads the list again itself.
  if (waiting === 0) set({ loaded: true, playlists: fresh.playlists });
}

function send<T>(work: () => Promise<T>): Promise<T> {
  waiting += 1;
  const done = line.then(work).finally(() => {
    waiting -= 1;
    if (waiting === 0) void refreshPlaylists().catch(() => {});
  });
  line = done.catch(() => {});
  return done;
}

const showOne = (id: number, change: (p: Playlist) => Playlist) => set({ playlists: state.playlists.map((p) => (p.id === id ? change(p) : p)) });
const failed = (what: string) => () => { toast(`${what}. Try again in a moment.`); };

// The playlist's songs as your stars have them, in order.
export function songsOf(playlist: Playlist, library: Library): Track[] {
  const known = new Map(library.tracks.map((t) => [t.id, t]));
  return playlist.trackIds.flatMap((id) => {
    const track = library.starred.has(id) ? known.get(id) : undefined;
    return track ? [{ ...track, starred: true }] : [];
  });
}

export const askPlaylist = (tracks: Track[], title: string) => set({ asking: { tracks, title } });
export const askName = (id: number | null = null, name = "") => set({ naming: { id, name } });
export const closeAsking = () => set({ asking: null });
export const closeNaming = () => set({ naming: null });

export async function createPlaylist(name: string, trackIds: string[] = []): Promise<Playlist> {
  const made = await send(() => api.createPlaylist(name, trackIds));
  if (!state.playlists.some((p) => p.id === made.id)) set({ playlists: [made, ...state.playlists] });
  return made;
}

export async function renamePlaylist(id: number, name: string) {
  const renamed = await send(() => api.changePlaylist(id, { name }));
  showOne(id, (p) => ({ ...p, name: renamed.name }));
}

export function addSongs(id: number, trackIds: string[], at?: number) {
  showOne(id, (p) => {
    const ids = [...p.trackIds];
    ids.splice(at ?? ids.length, 0, ...trackIds.filter((t) => !p.trackIds.includes(t)));
    return { ...p, trackIds: ids };
  });
  return send(() => api.addToPlaylist(id, trackIds, at)).then(() => {}, failed("Couldn't add that to the playlist"));
}

export function removeSong(id: number, track: Track, undo = false) {
  const at = state.playlists.find((p) => p.id === id)?.trackIds.indexOf(track.id) ?? -1;
  if (at < 0) return;
  showOne(id, (p) => ({ ...p, trackIds: p.trackIds.filter((t) => t !== track.id) }));
  if (undo) toast(`Took ${track.title} out of the playlist`, { label: "Undo", run: () => void addSongs(id, [track.id], at) });
  void send(() => api.removeFromPlaylist(id, track.id)).catch(failed(`Couldn't take ${track.title} out`));
}

export function reorder(id: number, trackIds: string[]) {
  showOne(id, (p) => ({ ...p, trackIds }));
  void send(() => api.changePlaylist(id, { trackIds })).catch(failed("Couldn't save the new order"));
}

export async function deletePlaylist(playlist: Playlist) {
  set({ playlists: state.playlists.filter((p) => p.id !== playlist.id) });
  try {
    await send(() => api.deletePlaylist(playlist.id));
    toast(`Deleted ${playlist.name}`, { label: "Undo", run: () => void send(() => api.restorePlaylist(playlist.id)).then(() => toast(`${playlist.name} is back`), failed("Couldn't bring it back")) });
  } catch { failed("Couldn't delete that playlist")(); }
}

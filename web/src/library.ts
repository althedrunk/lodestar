// Your stars, shared by every page so a star changes everywhere at once. While any song is
// still being made ready, the list refreshes every few seconds.
import { useSyncExternalStore } from "react";
import { api, type Track } from "./api.ts";
import { toast } from "./toast.ts";

export interface Library { loaded: boolean; tracks: Track[]; starred: ReadonlySet<string>; importsNeedingYou: number }

let tracks: Track[] = [];
let loaded = false;
let importsNeedingYou = 0;
// Stars clicked but not yet confirmed by the server, so the button answers at once.
const pending = new Map<string, boolean>();
let snapshot: Library = { loaded, tracks, starred: new Set(), importsNeedingYou };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function emit() {
  const starred = new Set(tracks.filter((t) => t.starred).map((t) => t.id));
  for (const [id, on] of pending) on ? starred.add(id) : starred.delete(id);
  snapshot = { loaded, tracks, starred, importsNeedingYou };
  listeners.forEach((listener) => listener());
}

export async function refreshLibrary(): Promise<void> {
  clearTimeout(timer);
  try {
    const fresh = await api.library();
    tracks = fresh.tracks;
    importsNeedingYou = fresh.importsNeedingYou ?? 0;
    loaded = true;
    emit();
  } finally {
    if (tracks.some((t) => t.state === "finding")) timer = setTimeout(() => void refreshLibrary().catch(() => {}), 5000);
  }
}

export function useLibrary(): Library {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => snapshot);
}

// After an unstar: a message with Undo, which puts the stars back as they were.
function offerUndo(trackIds: string[], removedAt: number | undefined, name: string | undefined) {
  const text = name ? `Removed ${name} from your stars` : "Removed from your stars";
  if (removedAt === undefined || trackIds.length === 0) return toast(text);
  toast(text, { label: "Undo", run: () => void restoreStars(trackIds, removedAt) });
}

async function restoreStars(trackIds: string[], removedAt: number) {
  for (const id of trackIds) pending.set(id, true);
  emit();
  try {
    await api.restoreStars(trackIds, removedAt);
    toast("Back in your stars");
  } catch {
    toast("Couldn't undo that. Try starring it again.");
  } finally {
    await refreshLibrary().catch(() => {});
    for (const id of trackIds) pending.delete(id);
    emit();
  }
}

export async function setTrackStar(id: string, on: boolean, title?: string) {
  const name = title ?? tracks.find((t) => t.id === id)?.title;
  pending.set(id, on);
  emit();
  try {
    if (on) {
      await api.starTrack(id);
      if (title) toast(`Added ${title} to your stars`);
    } else {
      const reply = await api.unstarTrack(id);
      offerUndo([id], reply?.removedAt, name);
    }
  } catch (error) {
    toast(on ? "Couldn't add that song. Try again in a moment." : "Couldn't remove that song. Try again in a moment.");
    throw error;
  } finally {
    await refreshLibrary().catch(() => {});
    pending.delete(id);
    emit();
  }
}

export async function setAlbumStar(albumId: string, trackIds: string[], on: boolean, title?: string) {
  // Only the songs that were starred come back with Undo.
  const wereStarred = trackIds.filter((id) => snapshot.starred.has(id));
  const name = title ?? tracks.find((t) => t.albumId === albumId)?.album ?? undefined;
  for (const id of trackIds) pending.set(id, on);
  emit();
  try {
    if (on) {
      await api.starAlbum(albumId);
      if (title) toast(`Added ${title} to your stars`);
    } else {
      const reply = await api.unstarAlbum(albumId);
      offerUndo(wereStarred, reply?.removedAt, name);
    }
  } catch (error) {
    toast("Couldn't change that album. Try again in a moment.");
    throw error;
  } finally {
    await refreshLibrary().catch(() => {});
    for (const id of trackIds) pending.delete(id);
    emit();
  }
}

// Fresh state for one song from the shared list, falling back to what a page loaded.
export function latest(library: Library, track: Track): Track {
  const known = library.tracks.find((t) => t.id === track.id);
  const starred = library.starred.has(track.id);
  return { ...track, ...(known ?? {}), starred };
}

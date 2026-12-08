// Small bits of shared screen state.
import { useSyncExternalStore } from "react";

let nowPlayingOpen = false;
const listeners = new Set<() => void>();

export function setNowPlaying(open: boolean) {
  nowPlayingOpen = open;
  listeners.forEach((listener) => listener());
}

export function useNowPlayingOpen(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => nowPlayingOpen);
}

// Phone-sized screens (the same 860px point where the website switches to its phone
// layout). Some extras, like the visualiser, are left to the Android app there.
const phoneQuery = matchMedia("(max-width: 860px)");
export function usePhoneLayout(): boolean {
  return useSyncExternalStore((listener) => {
    phoneQuery.addEventListener("change", listener);
    return () => phoneQuery.removeEventListener("change", listener);
  }, () => phoneQuery.matches);
}

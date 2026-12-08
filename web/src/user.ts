// Who's signed in, for the greeting and the account menu.
import { useSyncExternalStore } from "react";
import type { User } from "./api.ts";

let user: User | null = null;
const listeners = new Set<() => void>();

export function setUser(next: User | null) {
  user = next;
  listeners.forEach((listener) => listener());
}

export function useUser(): User | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => user);
}

export const firstName = (u: User | null) => u?.name.trim().split(/\s+/)[0] ?? "";

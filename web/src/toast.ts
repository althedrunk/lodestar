// Short messages that slide up above the player and go away on their own. A message can carry
// one button (Undo), and then stays a little longer.
import { useSyncExternalStore } from "react";

export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; text: string; action?: ToastAction }

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export const UNDO_MS = 6000;

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function toast(text: string, action?: ToastAction) {
  const id = nextId++;
  toasts = [...toasts.slice(-2), { id, text, action }];
  emit();
  setTimeout(() => dismissToast(id), action ? UNDO_MS : 3500);
}

export function useToasts(): Toast[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => toasts);
}

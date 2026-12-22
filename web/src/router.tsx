// A small router: the site has a handful of pages, so the History API is enough.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { pageChange } from "./motion.ts";

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const here = () => location.pathname + location.search;
// What the page shows; it catches up with the address once the old page has been captured.
let shown = here();
// Which page an address is: Import's tabs are one page.
export const pageKey = (path: string) => (path.startsWith("/import") ? "/import" : path);
let shownPath = pageKey(location.pathname);
// The address changes straight away; what's shown follows. A new page cross-fades; a change
// within the page (search typing, a tab in the address) doesn't.
function show(scrollUp: boolean) {
  const newPage = pageKey(location.pathname) !== shownPath;
  shownPath = pageKey(location.pathname);
  const run = () => flushSync(() => { shown = here(); if (scrollUp) window.scrollTo(0, 0); notify(); });
  if (newPage) pageChange(run); else run();
}
window.addEventListener("popstate", () => show(false));

export function navigate(to: string, options: { replace?: boolean } = {}) {
  if (to === here()) return;
  history[options.replace ? "replaceState" : "pushState"](null, "", to);
  show(!options.replace);
}

export function useLocation(): URL {
  const path = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => shown);
  return new URL(path, location.origin);
}

export function Link({ to, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return (
    <a
      href={to}
      {...props}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(to);
      }}
    />
  );
}

export const albumPath = (id: string) => `/album/${id}`;
export const playlistPath = (id: number) => `/playlist/${id}`;
export const artistPath = (id: string) => `/artist/${id}`;

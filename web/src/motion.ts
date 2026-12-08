// Motion helpers: a highlight that glides to whichever item is on (sidebar, tabs, chips)
// instead of jumping, and page changes that cross-fade instead of snapping.
import { useLayoutEffect, useRef } from "react";
import { getPrefs } from "./prefs.ts";

// Give the container class "glide"; its ::before is the highlight, placed over the child with
// class "on" through CSS variables. Pass what decides which child is on as `on`.
export function useGlide<T extends HTMLElement>(on: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const place = () => {
      const item = box.querySelector<HTMLElement>(".on");
      if (!item) { box.style.setProperty("--glide-o", "0"); return; }
      box.style.setProperty("--glide-x", `${item.offsetLeft}px`);
      box.style.setProperty("--glide-y", `${item.offsetTop}px`);
      box.style.setProperty("--glide-w", `${item.offsetWidth}px`);
      box.style.setProperty("--glide-h", `${item.offsetHeight}px`);
      box.style.setProperty("--glide-o", "1");
    };
    place();
    // The first placement is instant; after that it moves.
    const frame = requestAnimationFrame(() => box.classList.add("glide-ready"));
    const watch = new ResizeObserver(place);
    watch.observe(box);
    for (const child of box.children) watch.observe(child);
    void document.fonts?.ready.then(place);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [on]);
  return ref;
}

type WithTransition = Document & { startViewTransition?: (update: () => void | Promise<void>) => { finished: Promise<void> } };

// Resolves once the page that's showing has its content (no loading skeleton), or after `ms`.
// True if it did.
function settled(ms: number): Promise<boolean> {
  const loading = () => Boolean(document.querySelector(".route .skeleton"));
  if (!loading()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const main = document.querySelector(".main") ?? document.body;
    const done = (ok: boolean) => { watch.disconnect(); clearTimeout(timer); resolve(ok); };
    const watch = new MutationObserver(() => { if (!loading()) done(true); });
    const timer = setTimeout(() => done(false), ms);
    watch.observe(main, { childList: true, subtree: true });
  });
}

// Runs a page change inside a view transition where the browser has them: the old page stays
// on screen while the new one fetches what it shows (up to a moment), then the old fades out as
// the new rises in, so it never fades into a loading skeleton. Elsewhere it just runs, and the
// page fades in on its own.
export function pageChange(update: () => void) {
  const doc = document as WithTransition;
  const root = document.documentElement;
  if (!doc.startViewTransition || !getPrefs().animations || document.visibilityState !== "visible") { update(); return; }
  root.classList.add("vt", "vt-run");
  root.classList.remove("late");
  const run = doc.startViewTransition(async () => {
    update();
    if (!(await settled(700))) root.classList.add("late");
  });
  // The fixed bars only carry transition names while a change runs: a named element can't blur
  // what's behind it, so the player's frosted glass would otherwise stay see-through.
  void run.finished.finally(() => root.classList.remove("vt-run"));
}

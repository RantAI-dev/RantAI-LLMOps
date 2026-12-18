/** Gap kept above a heading that is scrolled to; matches the `scroll-mt-4` on lesson headings. */
const TOP_GAP = 16;

/** Where `scroller` has to be scrolled so that `el` sits just under its top edge, clamped to the scrollable range. */
export function scrollTargetTop(scroller: HTMLElement, el: HTMLElement): number {
  const raw = scroller.scrollTop + (el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - TOP_GAP;
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  return Math.min(max, Math.max(0, raw));
}

/**
 * Scrolls the app shell's `[data-app-scroll]` container to the element with this id. Only that container moves:
 * `scrollIntoView` and the browser's own `#hash` jump also scroll every ancestor, including the window, which pushed
 * the header off screen on the last section. Returns false when there is no such element or container.
 */
export function scrollToSection(id: string, smooth = true): boolean {
  const el = document.getElementById(id);
  const scroller = el?.closest<HTMLElement>("[data-app-scroll]") ?? null;
  if (!el || !scroller) return false;
  const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollTo({ top: scrollTargetTop(scroller, el), behavior: smooth && !reduce ? "smooth" : "auto" });
  return true;
}

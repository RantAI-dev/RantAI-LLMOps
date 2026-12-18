"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Calls `tick` once per animation frame while `running`. It idles while the tab is hidden or the figure has scrolled
 * out of view, and stops for good when the component unmounts, so a figure that trains never keeps a page busy.
 */
export function useFrameLoop(running: boolean, tick: () => void, watch: RefObject<Element | null>) {
  const tickRef = useRef(tick);
  useEffect(() => {
    tickRef.current = tick;
  });
  useEffect(() => {
    if (!running) return;
    let alive = true;
    let visible = true;
    let raf = 0;
    const el = watch.current;
    let io: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver((entries) => {
        visible = entries[entries.length - 1]?.isIntersecting ?? true;
      });
      io.observe(el);
    }
    const frame = () => {
      if (!alive) return;
      if (visible && !document.hidden) tickRef.current();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      io?.disconnect();
    };
  }, [running, watch]);
}

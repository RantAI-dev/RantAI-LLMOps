"use client";

import { useEffect } from "react";

import { useScrollSpy } from "@/modules/learn/components/lesson-toc";
import { progress } from "@/modules/learn/lib/progress-store";
import { scrollToSection } from "@/modules/learn/lib/scroll";

/** Records that the lesson was opened and, while the learner reads, which section they are in (so Continue can resume there). */
export function LessonTracker({ lessonId, sectionIds }: { lessonId: string; sectionIds: string[] }) {
  useEffect(() => {
    progress.opened(lessonId);
  }, [lessonId]);

  // In-page links (the contents list, heading anchors) and a `#section` in the address scroll only the app's own
  // scroll container, so the window never moves and the header stays put.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href^='#']") as HTMLAnchorElement | null;
      const id = a ? decodeURIComponent(a.getAttribute("href")!.slice(1)) : "";
      if (!id || !scrollToSection(id)) return;
      e.preventDefault();
      history.replaceState(null, "", `#${id}`);
    };
    document.addEventListener("click", onClick);
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) {
      const raf = requestAnimationFrame(() => {
        scrollToSection(id, false);
        if (window.scrollY) window.scrollTo(0, 0);
      });
      return () => {
        cancelAnimationFrame(raf);
        document.removeEventListener("click", onClick);
      };
    }
    return () => document.removeEventListener("click", onClick);
  }, [lessonId]);

  const active = useScrollSpy(sectionIds);
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => progress.section(lessonId, active), 1000);
    return () => clearTimeout(t);
  }, [lessonId, active]);

  return null;
}

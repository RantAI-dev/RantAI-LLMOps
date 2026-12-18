"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import { useProgress } from "@/modules/learn/lib/progress-store";

export type TocItem = { id: string; label: string };

/**
 * The section currently at the top of the reading area. The page scrolls inside the app shell's `[data-app-scroll]`
 * element, not the window, so that is the element watched.
 */
export function useScrollSpy(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join("|");
  useEffect(() => {
    const list = key ? key.split("|") : [];
    const first = list.length ? document.getElementById(list[0]) : null;
    const scroller = (first?.closest("[data-app-scroll]") as HTMLElement | null) ?? null;
    if (!scroller) return;
    let raf = 0;
    const compute = () => {
      raf = 0;
      const top = scroller.getBoundingClientRect().top;
      let cur: string | null = null;
      for (const id of list) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top - top <= 96) cur = id;
      }
      setActive((prev) => (prev === cur ? prev : cur));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    scroller.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    on();
    return () => {
      scroller.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [key]);
  return active;
}

/** Sticky table of contents with the current section highlighted and a tick once the checks or exercises are done. */
export function LessonToc({
  lessonId,
  items,
  checkPlan,
  exerciseIds,
}: {
  lessonId: string;
  items: TocItem[];
  checkPlan: Record<string, number>;
  exerciseIds: string[];
}) {
  const active = useScrollSpy(items.map((i) => i.id));
  const lp = useProgress().lessons[lessonId];
  const checksDone = Object.keys(checkPlan).length > 0 && Object.entries(checkPlan).every(([q, r]) => lp?.checks?.[q] === r);
  const exDone = exerciseIds.length > 0 && exerciseIds.every((e) => lp?.ex?.[e]?.solved);
  const done = (id: string) => (id === "checks" ? checksDone : id === "exercises" ? exDone : false);
  return (
    <nav aria-label="On this page" className="text-[13px]">
      <p className="mb-2 px-2 text-xs font-semibold tracking-wide text-ink-soft uppercase">On this page</p>
      <ul className="space-y-0.5 border-l border-hairline">
        {items.map((it) => (
          <li key={it.id}>
            <a
              href={`#${it.id}`}
              aria-current={active === it.id ? "location" : undefined}
              className={cn(
                "-ml-px flex items-start gap-1 border-l-2 py-1 pr-1 pl-2.5 leading-5 transition-colors",
                active === it.id ? "border-ink font-medium text-ink" : "border-transparent text-ink-soft hover:text-ink",
              )}
            >
              <span className="min-w-0 flex-1">{it.label}</span>
              {done(it.id) ? <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-label="Done" /> : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

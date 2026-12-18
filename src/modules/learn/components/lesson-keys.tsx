"use client";

import { Keyboard } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

/** True when a key press belongs to a form control or slider, not to the page. */
export function typingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t.matches("input, textarea, select, [role='slider'], [contenteditable='true']")) return true;
  return false;
}

/** Left and right arrows move between lessons; `?` opens the list of shortcuts. */
export function LessonKeys({ prevHref, nextHref }: { prevHref?: string; nextHref?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key === "?") {
        setOpen((v) => !v);
        return;
      }
      if (e.shiftKey) return;
      if (e.key === "ArrowLeft" && prevHref) router.push(prevHref);
      else if (e.key === "ArrowRight" && nextHref) router.push(nextHref);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, prevHref, nextHref]);

  return (
    <div className="relative">
      <Button type="button" variant="ghost" size="xs" aria-expanded={open} aria-controls="learn-shortcuts" onClick={() => setOpen((v) => !v)}>
        <Keyboard aria-hidden /> Shortcuts
      </Button>
      {open ? (
        <div id="learn-shortcuts" role="dialog" aria-label="Keyboard shortcuts" className="absolute right-0 z-20 mt-1 w-60 rounded-lg border border-border bg-popover p-3 text-xs shadow-lg">
          <dl className="space-y-1.5">
            <Row k="←" v="Previous lesson" />
            <Row k="→" v="Next lesson" />
            <Row k="/" v="Search (on the course page)" />
            <Row k="?" v="Show or hide this list" />
          </dl>
        </div>
      ) : null}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt>
        <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[11px]">{k}</kbd>
      </dt>
      <dd className="text-ink-soft">{v}</dd>
    </div>
  );
}

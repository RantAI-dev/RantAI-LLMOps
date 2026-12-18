"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { progress, useProgress } from "@/modules/learn/lib/progress-store";
import { STR } from "@/modules/learn/strings";

export type NavTarget = { id: string; code: string; title: string; trackName?: string };

/** End of a lesson: mark it complete, then go to the previous or next lesson (the next one may open the next track). */
export function LessonFooter({ lessonId, prev, next }: { lessonId: string; prev?: NavTarget; next?: NavTarget }) {
  const done = Boolean(useProgress().lessons[lessonId]?.completed);
  return (
    <div className="space-y-4" data-testid="lesson-footer">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
        <p className="text-sm text-ink-soft">{done ? "You marked this lesson complete." : "Finished reading? Mark the lesson so the course remembers it."}</p>
        <Button
          type="button"
          variant={done ? "outline" : "default"}
          aria-pressed={done}
          onClick={() => progress.completed(lessonId, !done)}
          title={done ? "Click to undo" : undefined}
        >
          {done ? (
            <>
              <Check className="size-4 text-success" aria-hidden /> Completed
            </>
          ) : (
            STR.markComplete
          )}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {prev ? (
          <NavCard href={`/learn/${prev.id}`} kicker="Previous" title={`${prev.code} · ${prev.title}`} icon="left" />
        ) : (
          <span />
        )}
        {next ? (
          <NavCard
            href={`/learn/${next.id}`}
            kicker={next.trackName ? `Next track: ${next.trackName}` : "Next"}
            title={`${next.code} · ${next.title}`}
            icon="right"
          />
        ) : (
          <NavCard href="/learn" kicker="Done" title="Back to the course" icon="right" />
        )}
      </div>
    </div>
  );
}

function NavCard({ href, kicker, title, icon }: { href: string; kicker: string; title: string; icon: "left" | "right" }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:bg-surface-2",
        icon === "right" ? "flex-row-reverse text-right" : "",
      )}
    >
      {icon === "left" ? <ArrowLeft className="size-4 shrink-0 text-ink-soft" aria-hidden /> : <ArrowRight className="size-4 shrink-0 text-ink-soft" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-ink-soft">{kicker}</span>
        <span className="block truncate text-sm font-medium text-ink">{title}</span>
      </span>
    </Link>
  );
}

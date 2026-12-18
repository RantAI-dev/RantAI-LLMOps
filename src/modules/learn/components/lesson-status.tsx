"use client";

import { Check } from "lucide-react";

import { Progress } from "@/components/ui/progress";
import { useProgress } from "@/modules/learn/lib/progress-store";

/** A tick once a lesson is complete, a small dot once it has been opened. */
export function LessonStatusMark({ id }: { id: string }) {
  const l = useProgress().lessons[id];
  if (l?.completed) return <Check className="size-3.5 shrink-0 text-success" aria-label="Completed" data-testid={`done-${id}`} />;
  if (l?.opened) return <span className="size-1.5 shrink-0 rounded-full bg-warning" role="img" aria-label="In progress" data-testid={`opened-${id}`} />;
  return null;
}

/** A thin bar with the share of the given lessons that are complete. */
export function TrackProgress({ ids }: { ids: string[] }) {
  const lessons = useProgress().lessons;
  const n = ids.filter((i) => lessons[i]?.completed).length;
  return (
    <div className="flex items-center gap-2" aria-label={`${n} of ${ids.length} completed`}>
      <Progress value={ids.length ? (100 * n) / ids.length : 0} className="h-1" />
      <span className="shrink-0 text-xs text-ink-soft tabular-nums">
        {n}/{ids.length}
      </span>
    </div>
  );
}

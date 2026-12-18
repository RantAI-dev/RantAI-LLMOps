"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useProgress } from "@/modules/learn/lib/progress-store";
import { STR } from "@/modules/learn/strings";

export type CourseLesson = { id: string; code: string; title: string };

/** Overall progress plus the Continue card (where the learner left off, or the first lesson). */
export function CourseProgress({ lessons }: { lessons: CourseLesson[] }) {
  const p = useProgress();
  const done = lessons.filter((l) => p.lessons[l.id]?.completed).length;
  const last = p.last && lessons.find((l) => l.id === p.last!.lessonId);
  const href = last ? `/learn/${last.id}${p.last?.sectionId ? `#${p.last.sectionId}` : ""}` : `/learn/${lessons[0]?.id ?? "a1"}`;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-lg border border-border bg-card p-4" data-testid="continue-card">
        {last ? (
          <>
            <p className="text-xs font-medium text-ink-soft">Where you left off</p>
            <p className="mt-1 text-sm font-medium text-ink">
              Continue: {last.code} · {last.title}
            </p>
          </>
        ) : (
          <>
            <p className="text-xs font-medium text-ink-soft">New here?</p>
            <p className="mt-1 text-sm font-medium text-ink">Begin with the first lesson of Foundations.</p>
          </>
        )}
        <Button className="mt-3" render={<Link href={href} />}>
          {last ? STR.continue : STR.start}
        </Button>
      </div>
      <div className="rounded-lg border border-border bg-card p-4">
        <p className="text-xs font-medium text-ink-soft">Your progress</p>
        <p className="mt-1 text-sm font-medium text-ink" data-testid="course-progress-text">
          {done} of {lessons.length} lessons completed
        </p>
        <Progress className="mt-3 h-2" value={lessons.length ? (100 * done) / lessons.length : 0} />
      </div>
    </div>
  );
}

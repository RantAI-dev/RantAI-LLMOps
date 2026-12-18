"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { chooseContinue, type CourseLessonRef } from "@/modules/learn/lib/continue";
import { useProgress } from "@/modules/learn/lib/progress-store";
import { STR } from "@/modules/learn/strings";

export type CourseLesson = CourseLessonRef;

/** Overall progress plus the Continue card (where the learner left off, or the first lesson). */
export function CourseProgress({ lessons }: { lessons: CourseLesson[] }) {
  const p = useProgress();
  const done = lessons.filter((l) => p.lessons[l.id]?.completed).length;
  const pick = chooseContinue(lessons, p);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-lg border border-border bg-card p-4" data-testid="continue-card" data-kind={pick?.kind}>
        {pick?.kind === "resume" ? (
          <>
            <p className="text-xs font-medium text-ink-soft">Where you left off</p>
            <p className="mt-1 text-sm font-medium text-ink">
              Continue: {pick.lesson.code} · {pick.lesson.title}
            </p>
          </>
        ) : null}
        {pick?.kind === "next" ? (
          <>
            <p className="text-xs font-medium text-ink-soft">Next in the course</p>
            <p className="mt-1 text-sm font-medium text-ink">
              Up next: {pick.lesson.code} · {pick.lesson.title}
            </p>
          </>
        ) : null}
        {pick?.kind === "finished" ? (
          <>
            <p className="text-xs font-medium text-ink-soft">All caught up</p>
            <p className="mt-1 text-sm font-medium text-ink">You&apos;ve finished the available lessons. More are on the way.</p>
          </>
        ) : null}
        {pick?.kind === "start" || !pick ? (
          <>
            <p className="text-xs font-medium text-ink-soft">New here?</p>
            <p className="mt-1 text-sm font-medium text-ink">Begin with the first lesson of Foundations.</p>
          </>
        ) : null}
        <Button className="mt-3" variant={pick?.kind === "finished" ? "outline" : "default"} render={<Link href={pick?.href ?? "/learn/a1"} />}>
          {pick?.kind === "resume"
            ? STR.continue
            : pick?.kind === "next"
              ? `Start ${pick.lesson.code}`
              : pick?.kind === "finished"
                ? `Review from ${pick.first.code}`
                : STR.start}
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

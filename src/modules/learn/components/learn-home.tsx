import Link from "next/link";

import { cn } from "@/lib/utils";
import { CourseProgress, type CourseLesson } from "@/modules/learn/components/course-progress";
import { LessonSearch } from "@/modules/learn/components/lesson-search";
import { LessonStatusMark, TrackProgress } from "@/modules/learn/components/lesson-status";
import { ResetProgress } from "@/modules/learn/components/reset-progress";
import { TRACKS } from "@/modules/learn/content/course";
import { getAllLessons } from "@/modules/learn/content/load";
import { readingMinutes } from "@/modules/learn/lib/reading-time";
import { STR } from "@/modules/learn/strings";
import type { Tone, TrackId } from "@/modules/learn/types";

const TONE: Record<Tone, string> = {
  blue: "bg-info-soft text-info",
  teal: "bg-success-soft text-success",
  purple: "bg-purple-soft text-purple",
  red: "bg-danger-soft text-danger",
  amber: "bg-warning-soft text-warning",
  green: "bg-success-soft text-success",
  slate: "bg-surface-2 text-ink-soft",
};

const PATHS: { name: string; who: string; tracks: TrackId[] }[] = [
  { name: "Build one", who: "For people who want to train and serve a model of their own", tracks: ["a", "b", "c", "d", "s", "e"] },
  { name: "Use one well", who: "For people building products on models that others trained", tracks: ["b", "c", "p", "g", "e"] },
  { name: "Look inside one", who: "For people who want to understand, and change, what a model does", tracks: ["c", "r", "d", "f", "w"] },
];

/** The course overview: search, where you left off, progress, and every track with its lessons. */
export async function LearnHome() {
  const lessons = await getAllLessons();
  const byId = new Map(lessons.map((l) => [l.id as string, l]));
  const figures = lessons.reduce((n, l) => n + l.body.filter((b) => b.kind === "figure").length, 0);
  const exercises = lessons.reduce((n, l) => n + l.exercises.length, 0);
  const available: CourseLesson[] = TRACKS.flatMap((t) => t.lessons)
    .filter((s) => s.status === "available")
    .map((s) => ({ id: s.id, code: s.id.toUpperCase(), title: s.title }));

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6" data-testid="learn-home">
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl leading-8 font-semibold tracking-tight text-ink">{STR.title}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-soft">{STR.subtitle}</p>
          </div>
          <ResetProgress />
        </div>
        <p className="text-xs text-ink-soft" data-testid="course-stats">
          {lessons.length} lessons · {figures} interactive figures · {exercises} exercises
        </p>
        <p className="text-xs text-ink-faint">{STR.credit}</p>
      </header>

      <LessonSearch />
      <CourseProgress lessons={available} />

      <section aria-label="Suggested paths" className="rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-semibold text-ink">Suggested paths</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {PATHS.map((p) => (
            <div key={p.name}>
              <p className="text-sm font-medium text-ink">{p.name}</p>
              <p className="mt-0.5 text-xs leading-5 text-ink-soft">{p.who}</p>
              <p className="mt-2 flex flex-wrap gap-1">
                {p.tracks.map((id) => {
                  const t = TRACKS.find((x) => x.id === id)!;
                  return (
                    <span key={id} title={t.name} className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", TONE[t.tone])}>
                      {t.code}
                    </span>
                  );
                })}
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        {TRACKS.map((t) => {
          const ready = t.lessons.filter((l) => l.status === "available");
          const planned = ready.length === 0;
          return (
            <section
              key={t.id}
              aria-label={`${t.code} · ${t.name}`}
              data-track={t.id}
              data-status={planned ? "planned" : "available"}
              className={cn("rounded-lg border border-border bg-card p-4", planned && "bg-surface/60")}
            >
              <div className={cn("flex items-start gap-3", planned && "opacity-70")}>
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-md text-sm font-bold", TONE[t.tone])}>{t.code}</span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] leading-5 font-semibold text-ink">{t.name}</h2>
                  <p className="mt-0.5 text-xs leading-5 text-ink-soft">{t.subtitle}</p>
                </div>
                {planned ? <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-soft">{STR.comingLater}</span> : null}
              </div>
              <p className={cn("mt-3 text-[13px] leading-5 text-ink-soft", planned && "opacity-70")}>{t.blurb}</p>
              {!planned ? (
                <div className="mt-3">
                  <TrackProgress ids={ready.map((l) => l.id)} />
                </div>
              ) : null}
              <ol className={cn("mt-3 space-y-0.5 text-[13px]", planned && "opacity-70")}>
                {t.lessons.map((l) => {
                  const lesson = byId.get(l.id);
                  const code = l.id.toUpperCase();
                  if (l.status !== "available" || !lesson) {
                    return (
                      <li key={l.id} className="flex items-baseline gap-2 px-2 py-1 text-ink-faint">
                        <span className="w-7 shrink-0 font-medium">{code}</span>
                        <span className="min-w-0 flex-1">{l.title}</span>
                      </li>
                    );
                  }
                  return (
                    <li key={l.id}>
                      <Link href={`/learn/${l.id}`} className="flex items-baseline gap-2 rounded-md px-2 py-1 text-ink hover:bg-surface-2">
                        <span className="w-7 shrink-0 font-medium">{code}</span>
                        <span className="min-w-0 flex-1">{l.title}</span>
                        <LessonStatusMark id={l.id} />
                        <span className="shrink-0 text-xs text-ink-soft">{readingMinutes(lesson)} min</span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}

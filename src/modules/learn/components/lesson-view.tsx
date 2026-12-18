import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { CheckQuestion } from "@/modules/learn/components/check-question";
import { ExerciseCard, ExerciseCounter } from "@/modules/learn/components/exercise-card";
import { LessonFooter, type NavTarget } from "@/modules/learn/components/lesson-footer";
import { LessonKeys } from "@/modules/learn/components/lesson-keys";
import { LessonMarkdown } from "@/modules/learn/components/lesson-markdown";
import { LessonToc, type TocItem } from "@/modules/learn/components/lesson-toc";
import { LessonTracker } from "@/modules/learn/components/lesson-tracker";
import { TrackRail } from "@/modules/learn/components/track-rail";
import { neighbours, STUB_BY_ID, TRACK_BY_ID } from "@/modules/learn/content/course";
import { FigureSlot } from "@/modules/learn/figures/figure-slot";
import { readingMinutes } from "@/modules/learn/lib/reading-time";
import { shuffleOrder } from "@/modules/learn/lib/shuffle";
import { STR } from "@/modules/learn/strings";
import type { Block, Lesson } from "@/modules/learn/types";

const CALLOUT: Record<"note" | "aside" | "warn", string> = {
  note: "border-info bg-info-soft",
  aside: "border-hairline bg-surface-2",
  warn: "border-warning bg-warning-soft",
};

const CREDIT: Record<Lesson["source"]["mode"], string> = { adapted: STR.creditAdapted, verbatim: STR.creditVerbatim };

function BodyBlock({ b }: { b: Block }) {
  switch (b.kind) {
    case "p":
      return <LessonMarkdown md={b.md} />;
    case "h":
      return (
        <h2 id={b.id} className="group mt-10 mb-3 scroll-mt-4 text-xl leading-7 font-semibold text-ink">
          {b.text}
          <a href={`#${b.id}`} aria-label={`Link to ${b.text}`} className="ml-2 text-ink-faint no-underline opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
            #
          </a>
        </h2>
      );
    case "callout":
      return (
        <aside className={cn("my-5 rounded-md border-l-4 px-4 py-3 text-[14px] leading-6", CALLOUT[b.tone])}>
          {b.title ? <p className="mb-1 font-semibold text-ink">{b.title}</p> : null}
          <LessonMarkdown md={b.md} />
        </aside>
      );
    case "figure":
      return <FigureSlot id={b.id} variant={b.variant} caption={b.caption ? <LessonMarkdown md={b.caption} inline /> : undefined} />;
  }
}

function SectionHeading({ id, children, aside }: { id: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-12 mb-4 flex items-baseline justify-between gap-3">
      <h2 id={id} className="scroll-mt-4 text-xl leading-7 font-semibold text-ink">
        {children}
      </h2>
      {aside}
    </div>
  );
}

function target(id: string): NavTarget | undefined {
  const stub = STUB_BY_ID.get(id);
  return stub ? { id, code: id.toUpperCase(), title: stub.title } : undefined;
}

/** One lesson page: rail, article, table of contents. Prose and maths are rendered here on the server. */
export function LessonView({ lesson }: { lesson: Lesson }) {
  const track = TRACK_BY_ID.get(lesson.track)!;
  const position = track.lessons.findIndex((l) => l.id === lesson.id) + 1;
  const minutes = readingMinutes(lesson);
  const { prev: prevId, next: nextId } = neighbours(lesson.id);
  const prev = prevId ? target(prevId) : undefined;
  const next = nextId ? target(nextId) : undefined;
  if (next && nextId && !track.lessons.some((l) => l.id === nextId)) {
    const nextTrack = [...TRACK_BY_ID.values()].find((t) => t.lessons.some((l) => l.id === nextId));
    if (nextTrack) next.trackName = `${nextTrack.code} · ${nextTrack.name}`;
  }

  const headings = lesson.body.filter((b): b is Extract<Block, { kind: "h" }> => b.kind === "h");
  const toc: TocItem[] = [
    ...headings.map((h) => ({ id: h.id, label: h.text })),
    { id: "takeaways", label: STR.takeaways },
    { id: "checks", label: STR.checks },
    { id: "exercises", label: STR.exercises },
    { id: "readings", label: STR.readings },
  ];
  const plan = Object.fromEntries(lesson.checks.map((q) => [q.id, q.options.findIndex((o) => o.correct)]));

  return (
    <div className="mx-auto grid w-full max-w-[1180px] gap-8 lg:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_180px]" data-testid="lesson-view" data-lesson={lesson.id}>
      <LessonTracker lessonId={lesson.id} sectionIds={toc.map((t) => t.id)} />
      <aside className="hidden self-start lg:sticky lg:top-0 lg:block lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
        <TrackRail track={track} currentId={lesson.id} />
      </aside>

      <article className="min-w-0 text-[15px] leading-7 text-ink">
        <div className="flex items-center justify-between gap-3">
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex flex-wrap items-center gap-1 text-[13px] text-ink-soft">
              <li>
                <Link href="/learn" className="hover:text-ink hover:underline">
                  Learn
                </Link>
              </li>
              <ChevronRight className="size-3.5 text-ink-faint" aria-hidden />
              <li>
                {track.code} · {track.name}
              </li>
              <ChevronRight className="size-3.5 text-ink-faint" aria-hidden />
              <li aria-current="page" className="font-semibold text-ink">
                {lesson.id.toUpperCase()}
              </li>
            </ol>
          </nav>
          <LessonKeys prevHref={prev ? `/learn/${prev.id}` : undefined} nextHref={next ? `/learn/${next.id}` : undefined} />
        </div>

        <p className="mt-5 text-[13px] font-medium text-ink-soft" data-testid="lesson-kicker">
          {lesson.id.toUpperCase()} · Lesson {position} of {track.lessons.length} · {minutes} min read
        </p>
        <h1 className="mt-1 text-3xl leading-9 font-semibold tracking-tight text-ink">{lesson.title}</h1>
        <p className="mt-3 text-base leading-7 text-ink-soft">{lesson.blurb}</p>

        {lesson.prereq.length ? (
          <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-ink-soft">{STR.before}</span>
            {lesson.prereq.map((p) => {
              const stub = STUB_BY_ID.get(p);
              const label = `${p.toUpperCase()} · ${stub?.title}`;
              // A lesson that is not published yet is named, but not linked.
              return stub?.status === "available" ? (
                <Link key={p} href={`/learn/${p}`} className="rounded-full border border-border bg-card px-2.5 py-0.5 font-medium text-ink hover:bg-surface-2">
                  {label}
                </Link>
              ) : (
                <span key={p} title={STR.comingLater} className="rounded-full border border-hairline bg-surface-2 px-2.5 py-0.5 font-medium text-ink-soft">
                  {label}
                </span>
              );
            })}
          </div>
        ) : null}

        <section aria-labelledby="goals-title" className="mt-6 rounded-lg border border-border bg-card px-4 py-3">
          <h2 id="goals-title" className="text-sm font-semibold text-ink">
            {STR.goals}
          </h2>
          <ul className="mt-2 ml-5 list-disc space-y-1 text-[14px] leading-6">
            {lesson.goals.map((g) => (
              <li key={g}>
                <LessonMarkdown md={g} inline />
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-6">
          {lesson.body.map((b, i) => (
            <BodyBlock key={i} b={b} />
          ))}
        </div>

        <SectionHeading id="takeaways">{STR.takeaways}</SectionHeading>
        <ul className="list-disc space-y-1.5 rounded-lg bg-surface-2 py-3 pr-4 pl-9 text-[14px] leading-6" data-testid="takeaways">
          {lesson.takeaways.map((t) => (
            <li key={t}>
              <LessonMarkdown md={t} inline />
            </li>
          ))}
        </ul>

        <SectionHeading id="checks">{STR.checks}</SectionHeading>
        <div className="space-y-4">
          {lesson.checks.map((q, qi) => (
            <CheckQuestion
              key={q.id}
              lessonId={lesson.id}
              qid={q.id}
              number={qi + 1}
              prompt={<LessonMarkdown md={q.prompt} inline />}
              options={q.options.map((o) => ({ label: <LessonMarkdown md={o.md} inline />, why: <LessonMarkdown md={o.why} inline /> }))}
              correctIndex={plan[q.id]}
              order={shuffleOrder(`${lesson.id}:${q.id}`, q.options.length)}
              plan={plan}
            />
          ))}
        </div>

        <SectionHeading id="exercises" aside={<ExerciseCounter lessonId={lesson.id} ids={lesson.exercises.map((e) => e.id)} />}>
          {STR.exercises}
        </SectionHeading>
        <div className="space-y-4">
          {lesson.exercises.map((e, ei) => (
            <ExerciseCard
              key={e.id}
              lessonId={lesson.id}
              exId={e.id}
              number={ei + 1}
              prompt={<LessonMarkdown md={e.prompt} inline />}
              answer={e.answer}
              hint={<LessonMarkdown md={e.hint} inline />}
              solution={<LessonMarkdown md={e.solution} inline />}
            />
          ))}
        </div>

        <SectionHeading id="readings">{STR.readings}</SectionHeading>
        <ul className="space-y-3 text-[14px] leading-6">
          {lesson.readings.map((r) => (
            <li key={r.title}>
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer" className="font-medium text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink">
                  {r.title}
                </a>
              ) : (
                <span className="font-medium text-ink">{r.title}</span>
              )}
              <span className="text-ink-soft">
                {" "}
                · {r.authors}, {r.year}
              </span>
              <p className="text-ink-soft">
                <LessonMarkdown md={r.why} inline />
              </p>
            </li>
          ))}
        </ul>

        {lesson.tryIt ? (
          <>
            <SectionHeading id="try-it">{STR.tryIt}</SectionHeading>
            <p className="rounded-lg border border-border bg-card px-4 py-3 text-[14px] leading-6">
              {lesson.tryIt.text}{" "}
              <Link href={lesson.tryIt.href} className="font-medium underline underline-offset-2">
                {lesson.tryIt.label}
              </Link>
            </p>
          </>
        ) : null}

        <div className="mt-12">
          <LessonFooter lessonId={lesson.id} prev={prev} next={next} />
          <p className="mt-6 text-center text-xs text-ink-faint">{CREDIT[lesson.source.mode]}</p>
        </div>
      </article>

      <aside className="hidden self-start xl:sticky xl:top-0 xl:block xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto">
        <LessonToc lessonId={lesson.id} items={toc} checkPlan={plan} exerciseIds={lesson.exercises.map((e) => e.id)} />
      </aside>
    </div>
  );
}

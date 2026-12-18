import type { LearnProgress } from "@/modules/learn/types";

export type CourseLessonRef = { id: string; code: string; title: string };

export type ContinueChoice =
  | { kind: "start"; lesson: CourseLessonRef; href: string }
  | { kind: "resume"; lesson: CourseLessonRef; href: string }
  | { kind: "next"; lesson: CourseLessonRef; after: CourseLessonRef; href: string }
  | { kind: "finished"; first: CourseLessonRef; href: string };

/**
 * What the overview's Continue card offers. A lesson that is still open is resumed where the learner left off. Once
 * the last-opened lesson is completed, the card moves to the next uncompleted lesson in syllabus order (wrapping to an
 * earlier one if everything after it is done), and when every available lesson is completed it says so.
 */
export function chooseContinue(lessons: CourseLessonRef[], p: LearnProgress): ContinueChoice | null {
  if (!lessons.length) return null;
  const done = (id: string) => !!p.lessons[id]?.completed;
  const last = p.last ? lessons.find((l) => l.id === p.last!.lessonId) : undefined;
  if (last && !done(last.id)) {
    const sec = p.last?.sectionId;
    return { kind: "resume", lesson: last, href: `/learn/${last.id}${sec ? `#${sec}` : ""}` };
  }
  const from = last ? lessons.indexOf(last) : -1;
  const ordered = [...lessons.slice(from + 1), ...lessons.slice(0, from + 1)];
  const next = ordered.find((l) => !done(l.id));
  if (!next) return { kind: "finished", first: lessons[0], href: `/learn/${lessons[0].id}` };
  if (last) return { kind: "next", lesson: next, after: last, href: `/learn/${next.id}` };
  const anyDone = lessons.some((l) => done(l.id));
  return anyDone ? { kind: "next", lesson: next, after: lessons[0], href: `/learn/${next.id}` } : { kind: "start", lesson: next, href: `/learn/${next.id}` };
}

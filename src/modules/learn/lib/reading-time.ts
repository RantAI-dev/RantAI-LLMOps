import { READING_WPM } from "@/modules/learn/strings";
import type { Lesson } from "@/modules/learn/types";

/** Prose of a markdown string with maths, code and markdown marks removed (what a reader actually reads). */
export function proseOf(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$\n]+\$/g, " ")
    .replace(/\[\[[a-z0-9-]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_#>]/g, " ");
}

export function countWords(text: string): number {
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

/** Words a reader reads in the lesson body, goals and takeaways. */
export function lessonWords(lesson: Lesson): number {
  let words = 0;
  for (const b of lesson.body) {
    if (b.kind === "p" || b.kind === "callout") words += countWords(proseOf(b.md));
    else if (b.kind === "h") words += countWords(b.text);
  }
  for (const t of [...lesson.goals, ...lesson.takeaways]) words += countWords(proseOf(t));
  return words;
}

/** `ceil(words / 200 + 0.75 per interactive figure + 0.5 per exercise)` minutes. */
export function readingMinutes(lesson: Lesson): number {
  const figures = lesson.body.filter((b) => b.kind === "figure").length;
  return Math.max(1, Math.ceil(lessonWords(lesson) / READING_WPM + 0.75 * figures + 0.5 * lesson.exercises.length));
}

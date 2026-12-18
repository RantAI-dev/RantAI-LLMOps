import type { FigureId } from "@/modules/learn/figures/ids";

export type TrackId = "a" | "b" | "c" | "r" | "d" | "s" | "e" | "m" | "p" | "g" | "f" | "w";
export type LessonId = `${TrackId}${number}`;

export type Tone = "blue" | "teal" | "purple" | "red" | "amber" | "green" | "slate";

export type LessonStub = { id: LessonId; title: string; status: "available" | "planned" };

export type Track = {
  id: TrackId;
  /** Upper-case letter shown in the badge, e.g. "A". */
  code: string;
  name: string;
  subtitle: string;
  blurb: string;
  tone: Tone;
  lessons: LessonStub[];
};

export type Block =
  /** Markdown with `$inline$` and `$$display$$` maths, `[[term|text]]` glossary links and fenced code. */
  | { kind: "p"; md: string }
  /** A heading: `id` is kebab-case and unique per lesson (anchor + table of contents). */
  | { kind: "h"; id: string; text: string }
  | { kind: "callout"; tone: "note" | "aside" | "warn"; title?: string; md: string }
  | { kind: "figure"; id: FigureId };

export type Option = { md: string; correct?: true; why: string };
export type Question = { id: string; prompt: string; options: Option[] };

export type NumberAnswer = { type: "number"; value: number; tol?: number; abs?: number; unit?: string };
export type TextAnswer = { type: "text"; accept: string[] };
export type Exercise = {
  id: string;
  prompt: string;
  answer: NumberAnswer | TextAnswer;
  hint: string;
  solution: string;
};

export type Reading = { title: string; authors: string; year: number; url?: string; why: string };
export type TryIt = { text: string; href: string; label: string };

export type Lesson = {
  id: LessonId;
  track: TrackId;
  title: string;
  blurb: string;
  keywords: string[];
  /** Glossary keys this lesson introduces. */
  terms: string[];
  prereq: LessonId[];
  goals: string[];
  body: Block[];
  takeaways: string[];
  checks: Question[];
  exercises: Exercise[];
  readings: Reading[];
  tryIt?: TryIt;
  /** Provenance for reviewers; never rendered. */
  source: { smileyId: string; files: string[] };
};

export type CheckPick = Record<string, number>;
export type ExerciseState = { solved?: true; hint?: true; solution?: true };
export type LessonProgress = {
  opened?: number;
  completed?: number;
  /** Question id to the index (in the lesson's own option order) of the option picked. */
  checks?: CheckPick;
  ex?: Record<string, ExerciseState>;
};
export type LearnProgress = {
  v: 1;
  lessons: Record<string, LessonProgress>;
  last?: { lessonId: string; sectionId?: string; at: number };
};

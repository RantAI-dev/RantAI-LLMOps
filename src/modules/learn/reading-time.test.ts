import { describe, expect, it } from "vitest";

import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { countWords, proseOf, readingMinutes } from "@/modules/learn/lib/reading-time";
import type { Lesson } from "@/modules/learn/types";

const base: Lesson = {
  id: "a1",
  track: "a",
  title: "T",
  blurb: "b",
  keywords: [],
  terms: [],
  prereq: [],
  goals: [],
  body: [],
  takeaways: [],
  checks: [],
  exercises: [],
  readings: [],
  source: { smileyId: "a1", files: [] },
};
const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

describe("proseOf / countWords", () => {
  it("drops maths, code and link targets but keeps the words", () => {
    const md = "Use **bold** text with $x^2 + y$ and $$\\sum_i x_i$$ and `code` and [a link](/learn/a2) and [[tensor|a matrix]].\n```py\nprint('hi')\n```";
    expect(countWords(proseOf(md))).toBe(13);
  });
});

describe("readingMinutes", () => {
  it("is ceil(words/200 + 0.75 per figure + 0.5 per exercise)", () => {
    const l: Lesson = {
      ...base,
      body: [
        { kind: "p", md: words(400) },
        { kind: "figure", id: "a1-dot" },
        { kind: "figure", id: "a1-matmul" },
      ],
      exercises: [
        { id: "e1", prompt: "p", answer: { type: "number", value: 1 }, hint: "h", solution: "s" },
        { id: "e2", prompt: "p", answer: { type: "number", value: 1 }, hint: "h", solution: "s" },
      ],
    };
    expect(readingMinutes(l)).toBe(Math.ceil(2 + 1.5 + 1)); // 5
  });
  it("is at least one minute and positive for every lesson", async () => {
    expect(readingMinutes(base)).toBe(1);
    for (const load of Object.values(LESSON_LOADERS)) expect(readingMinutes((await load()).default)).toBeGreaterThan(0);
  });
});

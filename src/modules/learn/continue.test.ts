import { describe, expect, it } from "vitest";

import { chooseContinue } from "@/modules/learn/lib/continue";
import type { LearnProgress } from "@/modules/learn/types";

const L = [
  { id: "a1", code: "A1", title: "One" },
  { id: "a2", code: "A2", title: "Two" },
  { id: "a3", code: "A3", title: "Three" },
];
const prog = (lessons: LearnProgress["lessons"], last?: LearnProgress["last"]): LearnProgress => ({ v: 1, lessons, last });
const done = { completed: true } as never;

describe("chooseContinue", () => {
  it("starts at the first lesson with no progress", () => {
    expect(chooseContinue(L, prog({}))).toMatchObject({ kind: "start", lesson: { id: "a1" } });
  });
  it("resumes an open lesson at its section", () => {
    const c = chooseContinue(L, prog({}, { lessonId: "a2", sectionId: "s", at: 1 } as never));
    expect(c).toMatchObject({ kind: "resume", href: "/learn/a2#s" });
  });
  it("moves on to the next uncompleted lesson once the last one is completed", () => {
    const c = chooseContinue(L, prog({ a1: done }, { lessonId: "a1", at: 1 } as never));
    expect(c).toMatchObject({ kind: "next", lesson: { id: "a2" }, after: { id: "a1" }, href: "/learn/a2" });
  });
  it("skips completed lessons and wraps to an earlier open one", () => {
    const c = chooseContinue(L, prog({ a2: done, a3: done }, { lessonId: "a3", at: 1 } as never));
    expect(c).toMatchObject({ kind: "next", lesson: { id: "a1" } });
    const d = chooseContinue(L, prog({ a1: done, a2: done }, { lessonId: "a1", at: 1 } as never));
    expect(d).toMatchObject({ kind: "next", lesson: { id: "a3" } });
  });
  it("says everything is finished when every lesson is completed", () => {
    const c = chooseContinue(L, prog({ a1: done, a2: done, a3: done }, { lessonId: "a3", at: 1 } as never));
    expect(c).toMatchObject({ kind: "finished", first: { id: "a1" } });
  });
  it("has nothing to offer without lessons", () => {
    expect(chooseContinue([], prog({}))).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyCheck,
  applyClearCheck,
  applyCompleted,
  applyExercise,
  applyOpened,
  applySection,
  EMPTY_PROGRESS,
  getProgress,
  parseProgress,
  PROGRESS_KEY,
  progress,
  resetProgressCacheForTests,
} from "@/modules/learn/lib/progress-store";

beforeEach(() => {
  window.localStorage.clear();
  resetProgressCacheForTests();
});
afterEach(() => vi.restoreAllMocks());

describe("parseProgress", () => {
  it("reads corrupt JSON, other versions and wrong shapes as empty", () => {
    expect(parseProgress(null)).toBe(EMPTY_PROGRESS);
    expect(parseProgress("{not json")).toBe(EMPTY_PROGRESS);
    expect(parseProgress(JSON.stringify({ v: 2, lessons: {} }))).toBe(EMPTY_PROGRESS);
    expect(parseProgress(JSON.stringify({ v: 1, lessons: [] }))).toBe(EMPTY_PROGRESS);
    expect(parseProgress("42")).toBe(EMPTY_PROGRESS);
  });
  it("keeps valid entries and drops invalid ones", () => {
    const raw = JSON.stringify({
      v: 1,
      lessons: {
        a1: { opened: 5, completed: "yes", checks: { q1: 2, q2: -1, q3: "x" }, ex: { e1: { solved: true, hint: 1 } } },
        a2: 7,
      },
      last: { lessonId: "a1", sectionId: "s", at: 9 },
    });
    expect(parseProgress(raw)).toEqual({
      v: 1,
      lessons: { a1: { opened: 5, checks: { q1: 2 }, ex: { e1: { solved: true } } } },
      last: { lessonId: "a1", sectionId: "s", at: 9 },
    });
  });
});

describe("pure updates", () => {
  const plan = { q1: 0, q2: 1 };
  it("opens a lesson once and remembers where the learner was", () => {
    const a = applyOpened(EMPTY_PROGRESS, "a1", 10);
    const b = applyOpened(applySection(a, "a1", "sec", 11), "a1", 12);
    expect(b.lessons.a1.opened).toBe(10);
    expect(b.last).toEqual({ lessonId: "a1", sectionId: "sec", at: 12 });
    expect(applyOpened(b, "a2", 13).last).toEqual({ lessonId: "a2", at: 13 });
  });
  it("completes a lesson by itself once every check is right, not before", () => {
    let p = applyCheck(EMPTY_PROGRESS, "a1", "q1", 0, plan, 1);
    expect(p.lessons.a1.completed).toBeUndefined();
    p = applyCheck(p, "a1", "q2", 0, plan, 2);
    expect(p.lessons.a1.completed).toBeUndefined();
    p = applyCheck(p, "a1", "q2", 1, plan, 3);
    expect(p.lessons.a1.completed).toBe(3);
    p = applyCheck(p, "a1", "q2", 0, plan, 4); // a later wrong pick does not un-complete
    expect(p.lessons.a1.completed).toBe(3);
    expect(applyClearCheck(p, "a1", "q2").lessons.a1.checks).toEqual({ q1: 0 });
  });
  it("lets the learner mark and un-mark completion, and records exercise steps", () => {
    let p = applyCompleted(EMPTY_PROGRESS, "a1", true, 5);
    expect(p.lessons.a1.completed).toBe(5);
    p = applyCompleted(p, "a1", false, 6);
    expect(p.lessons.a1.completed).toBeUndefined();
    p = applyExercise(applyExercise(p, "a1", "e1", { hint: true }), "a1", "e1", { solved: true });
    expect(p.lessons.a1.ex?.e1).toEqual({ hint: true, solved: true });
  });
});

describe("the store", () => {
  it("persists to localStorage and reads it back", () => {
    progress.completed("a1", true);
    expect(JSON.parse(window.localStorage.getItem(PROGRESS_KEY)!).lessons.a1.completed).toBeGreaterThan(0);
    resetProgressCacheForTests();
    expect(getProgress().lessons.a1.completed).toBeGreaterThan(0);
  });
  it("keeps working in memory when setItem throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => progress.completed("a1", true)).not.toThrow();
    expect(getProgress().lessons.a1.completed).toBeGreaterThan(0);
  });
  it("survives getItem throwing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(getProgress()).toBe(EMPTY_PROGRESS);
  });
  it("resets everything", () => {
    progress.completed("a1", true);
    progress.reset();
    expect(window.localStorage.getItem(PROGRESS_KEY)).toBeNull();
    expect(getProgress().lessons).toEqual({});
  });
});

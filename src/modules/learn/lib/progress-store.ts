"use client";

import { useSyncExternalStore } from "react";

import type { ExerciseState, LearnProgress, LessonProgress } from "@/modules/learn/types";

/** localStorage key of the learner's progress (versioned; advisory, nothing is gated by it). */
export const PROGRESS_KEY = "rantai.learn.v1";
const EVENT = "rantai-learn-progress";

export const EMPTY_PROGRESS: LearnProgress = Object.freeze({ v: 1, lessons: Object.freeze({}) }) as LearnProgress;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Reads what localStorage held. Corrupt JSON, another version or the wrong shape all read as "no progress". */
export function parseProgress(raw: string | null): LearnProgress {
  if (!raw) return EMPTY_PROGRESS;
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return EMPTY_PROGRESS;
  }
  if (!isObj(j) || j.v !== 1 || !isObj(j.lessons)) return EMPTY_PROGRESS;
  const lessons: Record<string, LessonProgress> = {};
  for (const [id, v] of Object.entries(j.lessons)) {
    if (!isObj(v)) continue;
    const l: LessonProgress = {};
    if (isTime(v.opened)) l.opened = v.opened;
    if (isTime(v.completed)) l.completed = v.completed;
    if (isObj(v.checks)) {
      const checks: Record<string, number> = {};
      for (const [q, pick] of Object.entries(v.checks)) {
        if (typeof pick === "number" && Number.isInteger(pick) && pick >= 0) checks[q] = pick;
      }
      l.checks = checks;
    }
    if (isObj(v.ex)) {
      const ex: Record<string, ExerciseState> = {};
      for (const [e, s] of Object.entries(v.ex)) {
        if (!isObj(s)) continue;
        const st: ExerciseState = {};
        if (s.solved === true) st.solved = true;
        if (s.hint === true) st.hint = true;
        if (s.solution === true) st.solution = true;
        ex[e] = st;
      }
      l.ex = ex;
    }
    lessons[id] = l;
  }
  const out: LearnProgress = { v: 1, lessons };
  if (isObj(j.last) && typeof j.last.lessonId === "string" && isTime(j.last.at)) {
    out.last = {
      lessonId: j.last.lessonId,
      at: j.last.at,
      ...(typeof j.last.sectionId === "string" ? { sectionId: j.last.sectionId } : {}),
    };
  }
  return out;
}

/* ---------- pure updates (tested directly) ---------- */

const withLesson = (p: LearnProgress, id: string, f: (l: LessonProgress) => LessonProgress): LearnProgress => ({
  ...p,
  lessons: { ...p.lessons, [id]: f(p.lessons[id] ?? {}) },
});

export function applyOpened(p: LearnProgress, id: string, now: number): LearnProgress {
  const next = withLesson(p, id, (l) => (l.opened ? l : { ...l, opened: now }));
  return { ...next, last: { lessonId: id, at: now, ...(p.last?.lessonId === id && p.last.sectionId ? { sectionId: p.last.sectionId } : {}) } };
}

export function applySection(p: LearnProgress, id: string, sectionId: string, now: number): LearnProgress {
  return { ...p, last: { lessonId: id, sectionId, at: now } };
}

/** The correct option index of each question of a lesson, to decide whether the lesson completes itself. */
export type CheckPlan = Record<string, number>;

export function applyCheck(p: LearnProgress, id: string, qid: string, pick: number, plan: CheckPlan, now: number): LearnProgress {
  return withLesson(p, id, (l) => {
    const checks = { ...(l.checks ?? {}), [qid]: pick };
    const all = Object.keys(plan).length > 0 && Object.entries(plan).every(([q, right]) => checks[q] === right);
    return { ...l, checks, ...(all && !l.completed ? { completed: now } : {}) };
  });
}

export function applyClearCheck(p: LearnProgress, id: string, qid: string): LearnProgress {
  return withLesson(p, id, (l) => {
    const checks = { ...(l.checks ?? {}) };
    delete checks[qid];
    return { ...l, checks };
  });
}

export function applyCompleted(p: LearnProgress, id: string, done: boolean, now: number): LearnProgress {
  return withLesson(p, id, (l) => {
    const next = { ...l };
    if (done) next.completed = now;
    else delete next.completed;
    return next;
  });
}

export function applyExercise(p: LearnProgress, id: string, exId: string, patch: ExerciseState): LearnProgress {
  return withLesson(p, id, (l) => ({ ...l, ex: { ...(l.ex ?? {}), [exId]: { ...(l.ex?.[exId] ?? {}), ...patch } } }));
}

/* ---------- the store ---------- */

let cacheRaw: string | null | undefined;
let cacheValue: LearnProgress = EMPTY_PROGRESS;
/** Used when localStorage refuses writes (private mode, quota), so progress still works until the tab closes. */
let memory: LearnProgress | null = null;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(PROGRESS_KEY);
  } catch {
    return null;
  }
}

export function getProgress(): LearnProgress {
  if (memory) return memory;
  const raw = readRaw();
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    cacheValue = parseProgress(raw);
  }
  return cacheValue;
}

function commit(next: LearnProgress) {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
    memory = null;
  } catch {
    memory = next;
  }
  window.dispatchEvent(new Event(EVENT));
}

function update(f: (p: LearnProgress) => LearnProgress) {
  commit(f(getProgress()));
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}

/** The learner's progress; the empty progress while rendering on the server. */
export function useProgress(): LearnProgress {
  return useSyncExternalStore(subscribe, getProgress, () => EMPTY_PROGRESS);
}

export const progress = {
  opened: (id: string) => update((p) => applyOpened(p, id, Date.now())),
  section: (id: string, sectionId: string) => update((p) => applySection(p, id, sectionId, Date.now())),
  check: (id: string, qid: string, pick: number, plan: CheckPlan) => update((p) => applyCheck(p, id, qid, pick, plan, Date.now())),
  clearCheck: (id: string, qid: string) => update((p) => applyClearCheck(p, id, qid)),
  completed: (id: string, done: boolean) => update((p) => applyCompleted(p, id, done, Date.now())),
  exercise: (id: string, exId: string, patch: ExerciseState) => update((p) => applyExercise(p, id, exId, patch)),
  reset: () => {
    try {
      window.localStorage.removeItem(PROGRESS_KEY);
    } catch {
      /* nothing stored */
    }
    memory = null;
    cacheRaw = undefined;
    window.dispatchEvent(new Event(EVENT));
  },
};

/** Test hook: forget module-level caches. */
export function resetProgressCacheForTests() {
  cacheRaw = undefined;
  cacheValue = EMPTY_PROGRESS;
  memory = null;
}

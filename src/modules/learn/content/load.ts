import type { Lesson, LessonId } from "@/modules/learn/types";

/**
 * Lesson modules, loaded on demand (server-side for the lesson page, and once for the search index in the browser).
 * Adding a lesson = a file in `en/lessons/`, a line here, and `status: "available"` in `course.ts`.
 */
export const LESSON_LOADERS: Record<string, () => Promise<{ default: Lesson }>> = {
  a1: () => import("@/modules/learn/content/en/lessons/a1"),
  a2: () => import("@/modules/learn/content/en/lessons/a2"),
  a3: () => import("@/modules/learn/content/en/lessons/a3"),
  a4: () => import("@/modules/learn/content/en/lessons/a4"),
  a5: () => import("@/modules/learn/content/en/lessons/a5"),
  a6: () => import("@/modules/learn/content/en/lessons/a6"),
  a7: () => import("@/modules/learn/content/en/lessons/a7"),
  a8: () => import("@/modules/learn/content/en/lessons/a8"),
  b1: () => import("@/modules/learn/content/en/lessons/b1"),
  b2: () => import("@/modules/learn/content/en/lessons/b2"),
  b3: () => import("@/modules/learn/content/en/lessons/b3"),
  b4: () => import("@/modules/learn/content/en/lessons/b4"),
  b5: () => import("@/modules/learn/content/en/lessons/b5"),
  c1: () => import("@/modules/learn/content/en/lessons/c1"),
  c2: () => import("@/modules/learn/content/en/lessons/c2"),
  c3: () => import("@/modules/learn/content/en/lessons/c3"),
  c4: () => import("@/modules/learn/content/en/lessons/c4"),
  c5: () => import("@/modules/learn/content/en/lessons/c5"),
  c6: () => import("@/modules/learn/content/en/lessons/c6"),
  c7: () => import("@/modules/learn/content/en/lessons/c7"),
  c8: () => import("@/modules/learn/content/en/lessons/c8"),
  c9: () => import("@/modules/learn/content/en/lessons/c9"),
  c10: () => import("@/modules/learn/content/en/lessons/c10"),
  c11: () => import("@/modules/learn/content/en/lessons/c11"),
  c12: () => import("@/modules/learn/content/en/lessons/c12"),
  d1: () => import("@/modules/learn/content/en/lessons/d1"),
  d2: () => import("@/modules/learn/content/en/lessons/d2"),
  d3: () => import("@/modules/learn/content/en/lessons/d3"),
  d4: () => import("@/modules/learn/content/en/lessons/d4"),
  d5: () => import("@/modules/learn/content/en/lessons/d5"),
  d6: () => import("@/modules/learn/content/en/lessons/d6"),
  d7: () => import("@/modules/learn/content/en/lessons/d7"),
  d8: () => import("@/modules/learn/content/en/lessons/d8"),
  d9: () => import("@/modules/learn/content/en/lessons/d9"),
  e1: () => import("@/modules/learn/content/en/lessons/e1"),
  e2: () => import("@/modules/learn/content/en/lessons/e2"),
  e3: () => import("@/modules/learn/content/en/lessons/e3"),
  e4: () => import("@/modules/learn/content/en/lessons/e4"),
  e5: () => import("@/modules/learn/content/en/lessons/e5"),
  e6: () => import("@/modules/learn/content/en/lessons/e6"),
  e7: () => import("@/modules/learn/content/en/lessons/e7"),
  f1: () => import("@/modules/learn/content/en/lessons/f1"),
  f2: () => import("@/modules/learn/content/en/lessons/f2"),
  f3: () => import("@/modules/learn/content/en/lessons/f3"),
  f4: () => import("@/modules/learn/content/en/lessons/f4"),
  g1: () => import("@/modules/learn/content/en/lessons/g1"),
  g2: () => import("@/modules/learn/content/en/lessons/g2"),
  g3: () => import("@/modules/learn/content/en/lessons/g3"),
  g4: () => import("@/modules/learn/content/en/lessons/g4"),
  g5: () => import("@/modules/learn/content/en/lessons/g5"),
  g6: () => import("@/modules/learn/content/en/lessons/g6"),
  g7: () => import("@/modules/learn/content/en/lessons/g7"),
  g8: () => import("@/modules/learn/content/en/lessons/g8"),
  g9: () => import("@/modules/learn/content/en/lessons/g9"),
  g10: () => import("@/modules/learn/content/en/lessons/g10"),
  g11: () => import("@/modules/learn/content/en/lessons/g11"),
  r1: () => import("@/modules/learn/content/en/lessons/r1"),
  r2: () => import("@/modules/learn/content/en/lessons/r2"),
  r3: () => import("@/modules/learn/content/en/lessons/r3"),
  r4: () => import("@/modules/learn/content/en/lessons/r4"),
  r5: () => import("@/modules/learn/content/en/lessons/r5"),
  r6: () => import("@/modules/learn/content/en/lessons/r6"),
  s1: () => import("@/modules/learn/content/en/lessons/s1"),
  s2: () => import("@/modules/learn/content/en/lessons/s2"),
  s3: () => import("@/modules/learn/content/en/lessons/s3"),
  s4: () => import("@/modules/learn/content/en/lessons/s4"),
  s5: () => import("@/modules/learn/content/en/lessons/s5"),
  s6: () => import("@/modules/learn/content/en/lessons/s6"),
  m1: () => import("@/modules/learn/content/en/lessons/m1"),
  m2: () => import("@/modules/learn/content/en/lessons/m2"),
  m3: () => import("@/modules/learn/content/en/lessons/m3"),
  m4: () => import("@/modules/learn/content/en/lessons/m4"),
  m5: () => import("@/modules/learn/content/en/lessons/m5"),
  p1: () => import("@/modules/learn/content/en/lessons/p1"),
  p2: () => import("@/modules/learn/content/en/lessons/p2"),
  p3: () => import("@/modules/learn/content/en/lessons/p3"),
  p4: () => import("@/modules/learn/content/en/lessons/p4"),
  p5: () => import("@/modules/learn/content/en/lessons/p5"),
  p6: () => import("@/modules/learn/content/en/lessons/p6"),
  w1: () => import("@/modules/learn/content/en/lessons/w1"),
  w2: () => import("@/modules/learn/content/en/lessons/w2"),
  w3: () => import("@/modules/learn/content/en/lessons/w3"),
  w4: () => import("@/modules/learn/content/en/lessons/w4"),
  w5: () => import("@/modules/learn/content/en/lessons/w5"),
  w6: () => import("@/modules/learn/content/en/lessons/w6"),
};

export async function getLesson(id: string): Promise<Lesson | null> {
  if (!Object.prototype.hasOwnProperty.call(LESSON_LOADERS, id)) return null;
  return (await LESSON_LOADERS[id]()).default;
}

export function availableIds(): LessonId[] {
  return Object.keys(LESSON_LOADERS) as LessonId[];
}

export async function getAllLessons(): Promise<Lesson[]> {
  return Promise.all(availableIds().map(async (id) => (await LESSON_LOADERS[id]()).default));
}

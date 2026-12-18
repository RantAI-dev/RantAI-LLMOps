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

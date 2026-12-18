import type { IndexedLesson } from "@/modules/learn/lib/search";

let cached: Promise<IndexedLesson[]> | null = null;

/**
 * The search index of every available lesson, loaded once in the browser (this module is imported on first focus of the
 * search box). It is the generated `search-index.json`, not the lessons themselves: run
 * `node --experimental-strip-types scripts/learn/build-search-index.mts` after adding or editing a lesson (a test fails
 * when the file is out of date).
 */
export function loadSearchIndex(): Promise<IndexedLesson[]> {
  cached ??= import("@/modules/learn/content/search-index.json").then((m) => m.default as IndexedLesson[]);
  return cached;
}

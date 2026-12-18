import { getAllLessons } from "@/modules/learn/content/load";
import { indexLesson, type IndexedLesson } from "@/modules/learn/lib/search";

let cached: Promise<IndexedLesson[]> | null = null;

/** The search index of every available lesson, built once in the browser (this module is imported on first focus of the search box). */
export function loadSearchIndex(): Promise<IndexedLesson[]> {
  cached ??= getAllLessons().then((ls) => ls.map(indexLesson));
  return cached;
}

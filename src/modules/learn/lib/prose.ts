/**
 * Plain text of a lesson and the search index built from it. This file imports nothing at run time, so the build script
 * (scripts/learn/build-search-index.mts) can load it with plain Node.
 */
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

export type IndexedLesson = {
  id: string;
  code: string;
  title: string;
  blurb: string;
  keywords: string;
  headings: { id: string; text: string }[];
  /** Body text split by the heading it sits under (`section` is that heading's id, if any). */
  chunks: { section?: string; text: string }[];
};

/** The first sentence of a passage, cut at `max` characters. */
export function firstSentence(text: string, max = 140): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(text);
  const s = (m ? m[0] : text).trim();
  return s.length > max ? `${s.slice(0, max - 3).trimEnd()}…` : s;
}

/** Every paragraph of a lesson as a chunk under its heading. Used by the tests; the shipped index is `slimIndex`. */
export function indexLesson(lesson: Lesson): IndexedLesson {
  const headings: IndexedLesson["headings"] = [];
  const chunks: IndexedLesson["chunks"] = [];
  let section: string | undefined;
  for (const b of lesson.body) {
    if (b.kind === "h") {
      section = b.id;
      headings.push({ id: b.id, text: b.text });
    } else if (b.kind === "p" || b.kind === "callout") {
      const text = proseOf(b.md).replace(/\s+/g, " ").trim();
      if (text) chunks.push({ section, text });
    }
  }
  return {
    id: lesson.id,
    code: lesson.id.toUpperCase(),
    title: lesson.title,
    blurb: lesson.blurb,
    keywords: lesson.keywords.join(" "),
    headings,
    chunks,
  };
}

/**
 * The index the Learn search box downloads: title, blurb, keywords, headings, the first sentence under each heading and the
 * takeaways. A word that only occurs deep inside a paragraph is not found, which keeps the file small as lessons are added.
 */
export function slimIndex(lesson: Lesson): IndexedLesson {
  const full = indexLesson(lesson);
  const seen = new Set<string | undefined>();
  const chunks: IndexedLesson["chunks"] = [];
  for (const c of full.chunks) {
    if (seen.has(c.section)) continue;
    seen.add(c.section);
    chunks.push({ ...(c.section ? { section: c.section } : {}), text: firstSentence(c.text, 220) });
  }
  for (const t of lesson.takeaways) {
    const text = proseOf(t).replace(/\s+/g, " ").trim();
    if (text) chunks.push({ section: "takeaways", text });
  }
  return { ...full, chunks };
}

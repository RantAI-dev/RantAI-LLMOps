import { proseOf } from "@/modules/learn/lib/reading-time";
import type { Lesson } from "@/modules/learn/types";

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

export type SearchHit = {
  id: string;
  code: string;
  title: string;
  /** Anchor of the section that matched best (a heading hit, or the heading above a body hit). */
  section?: string;
  sectionTitle?: string;
  snippet: string;
  score: number;
};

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

const tokens = (q: string) => q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function snippetAround(text: string, terms: string[]): string {
  const low = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = low.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.slice(0, 110);
  const from = Math.max(0, at - 40);
  const to = Math.min(text.length, at + 80);
  return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
}

/** The first sentence of a passage (cut at 140 characters), used as the snippet under a heading hit. */
function firstSentence(text: string): string {
  const m = /^.*?[.!?](?=\s|$)/.exec(text);
  const s = (m ? m[0] : text).trim();
  return s.length > 140 ? `${s.slice(0, 137).trimEnd()}…` : s;
}

/**
 * Ranks lessons for a query. Every word must appear somewhere in the lesson; a word in the title counts most, then
 * in a heading, then keywords and the blurb, then the body. Empty query returns nothing.
 */
export function searchLessons(index: IndexedLesson[], query: string, limit = 8): SearchHit[] {
  const terms = tokens(query);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const l of index) {
    const title = l.title.toLowerCase();
    const meta = `${l.keywords} ${l.blurb}`.toLowerCase();
    let score = 0;
    let ok = true;
    let best: { section?: string; text: string; heading?: boolean; w: number } | null = null;
    for (const t of terms) {
      let s = 0;
      if (title.includes(t)) s = Math.max(s, 100);
      const heading = l.headings.find((h) => h.text.toLowerCase().includes(t));
      if (heading) {
        s = Math.max(s, 40);
        if (!best || best.w < 40) best = { section: heading.id, text: heading.text, heading: true, w: 40 };
      }
      if (meta.includes(t)) s = Math.max(s, 20);
      const chunk = l.chunks.find((c) => c.text.toLowerCase().includes(t));
      if (chunk) {
        s = Math.max(s, 10);
        if (!best || best.w < 10) best = { section: chunk.section, text: chunk.text, w: 10 };
      }
      if (s === 0) {
        ok = false;
        break;
      }
      score += s;
    }
    if (!ok) continue;
    const sectionTitle = best?.section ? l.headings.find((h) => h.id === best!.section)?.text : undefined;
    hits.push({
      id: l.id,
      code: l.code,
      title: l.title,
      section: best?.section,
      sectionTitle,
      // A heading hit would only repeat the heading: show the first sentence under it instead.
      snippet: best?.heading
        ? firstSentence(l.chunks.find((c) => c.section === best!.section)?.text ?? l.blurb)
        : best
          ? snippetAround(best.text, terms)
          : l.blurb,
      score,
    });
  }
  return hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, undefined, { numeric: true })).slice(0, limit);
}

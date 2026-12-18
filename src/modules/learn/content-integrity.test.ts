import katex from "katex";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { LEARN_NAV, navGroups, SETTINGS_NAV } from "@/components/layout/nav";
import { ALL_STUBS, AVAILABLE_IDS, TRACKS } from "@/modules/learn/content/course";
import { GLOSSARY } from "@/modules/learn/content/glossary";
import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { FIGURE_IDS, FIGURE_VARIANTS } from "@/modules/learn/figures/ids";
import { KEBAB } from "@/modules/learn/lib/slug";
import { readingMinutes } from "@/modules/learn/lib/reading-time";
import type { Lesson } from "@/modules/learn/types";

/** Same pattern as the demo smoke test: wording that reads as an empty or failed screen. */
const BAD_TEXT = /not set up|not configured|not connected|failed to|something went wrong|application error|could not be loaded|unreachable|\bNo [^.\n]{0,40} yet\b|\bNone yet\b/i;
/** The original product's name and parts appear in strings.ts (the credit) only. */
const SMILEY = /\bSmiley\b|\bExplore\b(?:'s| ▸| view| tab)|GGUF Neuron|\bGNE\b|wspedit|Smiley Core|this machine/;
const SECTION_IDS = ["goals-title", "takeaways", "checks", "exercises", "readings", "try-it"];

const lessons: Lesson[] = [];
for (const id of Object.keys(LESSON_LOADERS)) lessons.push((await LESSON_LOADERS[id]()).default);

/** Every markdown/text string a learner can read in a lesson. */
function texts(l: Lesson): string[] {
  const out = [l.title, l.blurb, ...l.goals, ...l.takeaways];
  for (const b of l.body) {
    if (b.kind === "p" || b.kind === "callout") out.push(b.md);
    if (b.kind === "callout" && b.title) out.push(b.title);
    if (b.kind === "h") out.push(b.text);
    if (b.kind === "figure" && b.caption) out.push(b.caption);
  }
  for (const q of l.checks) out.push(q.prompt, ...q.options.flatMap((o) => [o.md, o.why]));
  for (const e of l.exercises) out.push(e.prompt, e.hint, e.solution);
  for (const r of l.readings) out.push(r.title, r.authors, r.why);
  if (l.tryIt) out.push(l.tryIt.text, l.tryIt.label);
  return out;
}

/** The TeX of every `$..$` and `$$..$$` in a markdown string (code fences ignored). */
function maths(md: string): string[] {
  const s = md.replace(/```[\s\S]*?```/g, "");
  const found: string[] = [];
  const rest = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, t: string) => (found.push(t), " "));
  rest.replace(/\$([^$\n]+?)\$/g, (_m, t: string) => (found.push(t), " "));
  return found;
}

describe("the catalogue", () => {
  it("has 12 tracks and 85 lessons with unique, well-formed ids", () => {
    expect(TRACKS).toHaveLength(12);
    expect(ALL_STUBS).toHaveLength(85);
    expect(new Set(ALL_STUBS.map((s) => s.id)).size).toBe(85);
    for (const t of TRACKS) {
      expect(t.code).toBe(t.id.toUpperCase());
      for (const s of t.lessons) {
        expect(s.id, s.id).toMatch(/^[a-z]\d{1,2}$/);
        expect(s.id[0], s.id).toBe(t.id);
        expect(s.title.length).toBeGreaterThan(3);
      }
      expect(t.lessons.map((l) => l.id)).toEqual(t.lessons.map((_, i) => `${t.id}${i + 1}`));
    }
  });
  it("has a content module for every available lesson and no module for a planned one", () => {
    expect(Object.keys(LESSON_LOADERS).sort()).toEqual([...AVAILABLE_IDS].sort());
    const dir = resolve(process.cwd(), "src/modules/learn/content/en/lessons");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, ""));
    expect(files.sort()).toEqual([...AVAILABLE_IDS].sort());
  });
  it("matches each lesson to its stub", () => {
    for (const l of lessons) {
      const stub = ALL_STUBS.find((s) => s.id === l.id);
      expect(stub?.status, l.id).toBe("available");
      expect(stub?.title, l.id).toBe(l.title);
      expect(l.id[0], l.id).toBe(l.track);
    }
  });
});

describe.each(lessons.map((l) => [l.id, l] as const))("lesson %s", (_id, l) => {
  it("has well-formed headings, figures and sections", () => {
    const ids = l.body.filter((b) => b.kind === "h").map((b) => (b as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(KEBAB);
      expect(SECTION_IDS).not.toContain(id);
    }
    for (const b of l.body) {
      if (b.kind !== "figure") continue;
      expect(FIGURE_IDS).toContain(b.id);
      if (b.variant !== undefined) expect(FIGURE_VARIANTS[b.id] ?? [], `variant of ${b.id}`).toContain(b.variant);
      if (b.caption !== undefined) expect(b.caption.trim().length, `caption of ${b.id}`).toBeGreaterThan(40);
    }
    expect(["adapted", "verbatim"], "source.mode").toContain(l.source.mode);
    expect(l.source.mode, "tracks A to C are adapted, D to W verbatim").toBe("abc".includes(l.track) ? "adapted" : "verbatim");
    expect(l.goals.length).toBeGreaterThan(0);
    expect(l.takeaways.length).toBeGreaterThan(0);
    expect(l.readings.length).toBeGreaterThan(0);
    expect(readingMinutes(l)).toBeGreaterThan(0);
  });
  it("has questions with exactly one right answer and an explanation for every option", () => {
    expect(l.checks.length).toBeGreaterThan(0);
    expect(new Set(l.checks.map((q) => q.id)).size).toBe(l.checks.length);
    for (const q of l.checks) {
      expect(q.options.length, q.id).toBeGreaterThanOrEqual(3);
      expect(q.options.filter((o) => o.correct), q.id).toHaveLength(1);
      for (const o of q.options) {
        expect(o.md.trim().length).toBeGreaterThan(0);
        expect(o.why.trim().length).toBeGreaterThan(0);
      }
    }
  });
  it("has exercises with a finite answer, a sane tolerance, a hint and a solution", () => {
    expect(new Set(l.exercises.map((e) => e.id)).size).toBe(l.exercises.length);
    for (const e of l.exercises) {
      if (e.answer.type === "number") {
        expect(Number.isFinite(e.answer.value), e.id).toBe(true);
        const tol = e.answer.tol ?? 0.02;
        expect(tol, e.id).toBeGreaterThanOrEqual(0);
        expect(tol, e.id).toBeLessThanOrEqual(0.1);
        // tol 0 means an exact answer (a count, an exactly computed decimal): it must say how much float slack to allow.
        if (tol === 0) expect(e.answer.abs ?? 0, e.id).toBeGreaterThan(0);
      } else {
        expect(e.answer.accept.length, e.id).toBeGreaterThan(0);
      }
      expect(e.hint.trim().length).toBeGreaterThan(0);
      expect(e.solution.trim().length).toBeGreaterThan(0);
    }
  });
  it("lists prerequisites that exist and come earlier", () => {
    const order = ALL_STUBS.map((s) => s.id as string);
    for (const p of l.prereq) {
      expect(order, p).toContain(p);
      expect(order.indexOf(p)).toBeLessThan(order.indexOf(l.id));
    }
  });
  it("links only to lessons and headings that exist, and to glossary terms that exist", () => {
    for (const t of texts(l)) {
      for (const m of t.matchAll(/\]\(\/learn\/([a-z]\d{1,2})(?:#([a-z0-9-]+))?\)/g)) {
        const stub = ALL_STUBS.find((s) => s.id === m[1]);
        expect(stub, `link to ${m[1]}`).toBeDefined();
        if (m[2] && stub?.status === "available") {
          const target = lessons.find((x) => x.id === m[1])!;
          expect(target.body.some((b) => b.kind === "h" && b.id === m[2]), `#${m[2]} in ${m[1]}`).toBe(true);
        }
      }
      for (const m of t.matchAll(/\[\[([a-z0-9-]+)\|[^\]]+\]\]/g)) expect(GLOSSARY[m[1]], `glossary term ${m[1]}`).toBeDefined();
    }
    for (const term of l.terms) expect(GLOSSARY[term], `term ${term}`).toBeDefined();
  });
  it("has no maths markers in the fields that are shown as plain text", () => {
    const plain = [l.title, l.blurb, ...l.keywords];
    for (const b of l.body) {
      if (b.kind === "h") plain.push(b.text);
      if (b.kind === "callout" && b.title) plain.push(b.title);
    }
    for (const r of l.readings) plain.push(r.title, r.authors);
    if (l.tryIt) plain.push(l.tryIt.text, l.tryIt.label);
    for (const t of plain) expect(t, `plain text with a $: ${t}`).not.toContain("$");
  });
  it("points the try-it link at a real page", () => {
    if (!l.tryIt) return;
    const hrefs = [...navGroups({ duo: true }).flatMap((g) => g.items.map((i) => i.href)), LEARN_NAV.href, SETTINGS_NAV.href];
    expect(hrefs).toContain(l.tryIt.href);
  });
  it("typesets every formula without a KaTeX error", () => {
    let n = 0;
    for (const t of texts(l)) {
      for (const tex of maths(t)) {
        n++;
        expect(() => katex.renderToString(tex, { throwOnError: true, strict: "ignore" }), tex).not.toThrow();
      }
    }
    expect(n).toBeGreaterThan(0);
  });
  it("names no Smiley product, and reads like a working screen", () => {
    for (const t of texts(l)) {
      expect(t).not.toMatch(SMILEY);
      expect(t).not.toMatch(BAD_TEXT);
    }
  });
});

describe("the glossary", () => {
  it("has well-formed keys and entries that name no Smiley product and read like a working screen", () => {
    for (const [key, g] of Object.entries(GLOSSARY)) {
      expect(key, key).toMatch(KEBAB);
      expect(g.term.trim().length, key).toBeGreaterThan(1);
      expect(g.short.trim().length, key).toBeGreaterThan(20);
      expect(`${g.term} ${g.short}`, key).not.toMatch(SMILEY);
      expect(`${g.term} ${g.short}`, key).not.toMatch(BAD_TEXT);
      expect(g.short, `${key}: tooltips are plain text`).not.toMatch(/\$|\*\*|\[\[|<[a-z]/);
    }
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { AVAILABLE_IDS } from "@/modules/learn/content/course";
import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { loadSearchIndex } from "@/modules/learn/content/search-index";
import { slimIndex } from "@/modules/learn/lib/prose";
import { searchLessons } from "@/modules/learn/lib/search";

const file = resolve(process.cwd(), "src/modules/learn/content/search-index.json");

describe("the generated search index", () => {
  it("is exactly what a fresh build gives (run scripts/learn/build-search-index.mts when this fails)", async () => {
    const lessons = await Promise.all(AVAILABLE_IDS.map(async (id) => (await LESSON_LOADERS[id]()).default));
    const fresh = `[\n${lessons.map((l) => `  ${JSON.stringify(slimIndex(l))}`).join(",\n")}\n]\n`;
    expect(readFileSync(file, "utf8") === fresh, "search-index.json is out of date: run scripts/learn/build-search-index.mts").toBe(true);
  });
  it("loads in the browser as the same list, and still finds the course by topic", async () => {
    const index = await loadSearchIndex();
    expect(index.map((l) => l.id)).toEqual([...AVAILABLE_IDS]);
    const hits = searchLessons(index, "attention").map((h) => h.id);
    // the lessons with the word in their title come first (there are more than the 8 results a search returns once the course grows)
    const titled = index.filter((l) => /attention/i.test(l.title)).map((l) => l.id);
    expect(titled.length).toBeGreaterThanOrEqual(3);
    expect(hits).toEqual(expect.arrayContaining(titled.slice(0, 8)));
    expect(hits.slice(0, Math.min(8, titled.length))).toEqual(expect.arrayContaining(["c1", "c3"]));
    expect(searchLessons(index, "")).toEqual([]);
  });
  it("is slim: one sentence per section, not the paragraphs", async () => {
    const index = await loadSearchIndex();
    for (const l of index) {
      const sections = new Set(l.chunks.map((c) => c.section));
      expect(l.chunks.length, l.id).toBeLessThanOrEqual(l.headings.length + 1 + 12);
      for (const c of l.chunks) expect(c.text.length, `${l.id} ${c.section}`).toBeLessThanOrEqual(240);
      expect(sections.size).toBeGreaterThan(0);
    }
    expect(readFileSync(file, "utf8").length).toBeLessThan(120_000);
  });
});

import { describe, expect, it } from "vitest";

import { getAllLessons } from "@/modules/learn/content/load";
import { indexLesson, searchLessons, type IndexedLesson } from "@/modules/learn/lib/search";

const mk = (id: string, title: string, over: Partial<IndexedLesson> = {}): IndexedLesson => ({
  id,
  code: id.toUpperCase(),
  title,
  blurb: "",
  keywords: "",
  headings: [],
  chunks: [],
  ...over,
});

describe("searchLessons", () => {
  const index = [
    mk("c1", "Why attention", { chunks: [{ text: "A fixed state cannot hold a long sentence." }] }),
    mk("c2", "Queries, keys and values", { keywords: "attention qkv", headings: [{ id: "scores", text: "Scores" }] }),
    mk("c3", "The causal mask", { headings: [{ id: "attention-matrix", text: "The attention matrix" }], chunks: [{ section: "attention-matrix", text: "Each row of attention weights sums to one." }] }),
    mk("c4", "Many heads", { chunks: [{ text: "Each head runs attention on its own slice." }] }),
    mk("b1", "Tokens", { chunks: [{ text: "Text is cut into tokens." }] }),
  ];
  it("returns nothing for an empty query", () => {
    expect(searchLessons(index, "")).toEqual([]);
    expect(searchLessons(index, "   ")).toEqual([]);
  });
  it("finds the lessons that mention a word, and ranks title above heading above keyword above body", () => {
    const hits = searchLessons(index, "attention");
    expect(hits.map((h) => h.id)).toEqual(["c1", "c3", "c2", "c4"]);
  });
  it("points at the heading when the hit is a heading, or at the section above a body hit", () => {
    const [top] = searchLessons(index, "attention matrix");
    expect(top).toMatchObject({ id: "c3", section: "attention-matrix", sectionTitle: "The attention matrix" });
    expect(top.snippet.length).toBeGreaterThan(0);
  });
  it("does not repeat the heading as the snippet of a heading hit: it shows the first sentence of that section", () => {
    const [top] = searchLessons(index, "attention matrix");
    expect(top.snippet).toBe("Each row of attention weights sums to one.");
    expect(top.snippet).not.toContain(top.sectionTitle!);
  });
  it("requires every word to appear", () => {
    expect(searchLessons(index, "attention tokens")).toEqual([]);
    expect(searchLessons(index, "zzzz")).toEqual([]);
  });
  it("honours the limit", () => {
    expect(searchLessons(index, "attention", 2)).toHaveLength(2);
  });
});

describe("the real lessons", () => {
  it("find the dot product in a1 and a squash heading in a2", async () => {
    const idx = (await getAllLessons()).map(indexLesson);
    expect(searchLessons(idx, "dot product")[0].id).toBe("a1");
    const squash = searchLessons(idx, "squash").find((h) => h.id === "a2");
    expect(squash?.section).toBe("why-a-network-needs-a-squash");
    for (const h of searchLessons(idx, "matrix")) expect(h.snippet.toLowerCase(), h.id).not.toBe(h.sectionTitle?.toLowerCase());
  });
});

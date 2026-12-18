import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import data from "@/modules/learn/figures/embeddings.json";
import { CORPORA, groupOf, makeCorpus } from "@/modules/learn/lib/corpus";

const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
const vec = (w: string) => data.vectors[data.words.indexOf(w)];
const nearest = (v: number[], skip: string[], n = 1) =>
  data.words
    .map((w, i) => ({ w, c: cos(v, data.vectors[i]) }))
    .filter((x) => !skip.includes(x.w))
    .sort((a, b) => b.c - a.c)
    .slice(0, n)
    .map((x) => x.w);
const analogy = (a: string, b: string, c: string) => vec(a).map((x, d) => x - vec(b)[d] + vec(c)[d]);

describe("precomputed embeddings (scripts/learn/precompute-embeddings.mts)", () => {
  it("still matches the corpus it was trained on", () => {
    const spec = CORPORA.embed;
    const hash = createHash("sha256").update(makeCorpus(spec.seed, spec.sentences)).digest("hex").slice(0, 16);
    expect(data.meta.corpusHash).toBe(hash);
  });
  it("has a vector and two plane positions for every word", () => {
    const n = data.words.length;
    expect(data.vectors).toHaveLength(n);
    expect(data.xyTrained).toHaveLength(n);
    expect(data.xyRandom).toHaveLength(n);
    for (const v of data.vectors) expect(v).toHaveLength(data.meta.dim);
    expect(data.groups).toEqual(data.words.map(groupOf));
  });
  it("words that keep the same company end up close: names with names, objects with objects", () => {
    expect(nearest(vec("mira"), ["mira"], 3).every((w) => groupOf(w) === "name")).toBe(true);
    expect(nearest(vec("book"), ["book"], 3).every((w) => groupOf(w) === "object")).toBe(true);
    expect(cos(vec("mira"), vec("tomas"))).toBeGreaterThan(cos(vec("mira"), vec("book")));
  });
  it("some relations are a consistent direction and some are not (the lesson's measured examples)", () => {
    expect(nearest(analogy("oslo", "norway", "chile"), ["oslo", "norway", "chile"])[0]).toBe("santiago");
    expect(nearest(analogy("tokyo", "japan", "peru"), ["tokyo", "japan", "peru"])[0]).toBe("oslo");
    // the same country-to-capital relation lands on a capital each time, but not always the right one
    expect(nearest(analogy("nairobi", "kenya", "egypt"), ["nairobi", "kenya", "egypt"])[0]).not.toBe("cairo");
    for (const [a, b, c] of [["oslo", "norway", "chile"], ["tokyo", "japan", "peru"], ["nairobi", "kenya", "egypt"]]) {
      expect(groupOf(nearest(analogy(a, b, c), [a, b, c])[0])).toBe("capital");
    }
  });
});

import { describe, expect, it } from "vitest";

import { applyTopK, applyTopP, distribution, drawIndex, entropy, rankOf, softmaxT } from "@/modules/learn/lib/sampling";

const LOGITS = [3, 2, 1, 0, -1];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("sampling", () => {
  it("softmax sums to 1; a low temperature sharpens it and a high one flattens it", () => {
    const cold = softmaxT(LOGITS, 0.2);
    const warm = softmaxT(LOGITS, 1);
    const hot = softmaxT(LOGITS, 2);
    for (const p of [cold, warm, hot]) expect(sum(p)).toBeCloseTo(1, 12);
    expect(cold[0]).toBeGreaterThan(warm[0]);
    expect(warm[0]).toBeGreaterThan(hot[0]);
    expect(entropy(cold)).toBeLessThan(entropy(hot));
  });

  it("temperature 0 is greedy", () => {
    expect(softmaxT(LOGITS, 0)).toEqual([1, 0, 0, 0, 0]);
  });

  it("top-k keeps exactly k tokens and renormalises", () => {
    const p = applyTopK(softmaxT(LOGITS), 2);
    expect(p.filter((v) => v > 0)).toHaveLength(2);
    expect(sum(p)).toBeCloseTo(1, 12);
    expect(p[0] / p[1]).toBeCloseTo(Math.exp(1), 10);
  });

  it("top-p keeps the smallest set that reaches p, and always at least one token", () => {
    const base = softmaxT(LOGITS);
    expect(base[0]).toBeLessThan(0.7);
    const kept = applyTopP(base, 0.7).filter((v) => v > 0).length;
    expect(base.slice(0, kept).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(0.7);
    expect(base.slice(0, kept - 1).reduce((a, b) => a + b, 0)).toBeLessThan(0.7);
    expect(applyTopP(base, 0.0001).filter((v) => v > 0)).toHaveLength(1);
    expect(applyTopP(base, 1)).toEqual(base);
  });

  it("ties are broken by position, so the result does not depend on the sort", () => {
    expect(rankOf([0.2, 0.4, 0.4])).toEqual([1, 2, 0]);
  });

  it("distribution applies temperature, then top-k, then top-p", () => {
    const d = distribution(LOGITS, { temperature: 1, topK: 3, topP: 0.9 });
    expect(sum(d)).toBeCloseTo(1, 12);
    expect(d[3]).toBe(0);
    expect(d[4]).toBe(0);
  });

  it("drawIndex follows the cumulative distribution and never lands on a zero-probability token", () => {
    const p = [0.5, 0, 0.5];
    expect(drawIndex(p, 0)).toBe(0);
    expect(drawIndex(p, 0.49)).toBe(0);
    expect(drawIndex(p, 0.5)).toBe(2);
    expect(drawIndex(p, 0.999999)).toBe(2);
    const counts = [0, 0, 0];
    for (let i = 0; i < 1000; i++) counts[drawIndex(p, (i + 0.5) / 1000)]++;
    expect(counts).toEqual([500, 0, 500]);
  });
});

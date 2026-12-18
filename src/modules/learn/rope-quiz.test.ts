import { describe, expect, it } from "vitest";

import c5 from "@/modules/learn/content/en/lessons/c5";
import { MICRO_CONFIG } from "@/modules/learn/lib/micro";

describe("c5 quiz: which RoPE pair separates a gap of 200 from a gap of 300", () => {
  const hd = MICRO_CONFIG.dim / MICRO_CONFIG.heads;
  const rates = Array.from({ length: hd / 2 }, (_, j) => Math.pow(MICRO_CONFIG.theta, (-2 * j) / hd));
  const separation = rates.map((w) => Math.abs(Math.cos(200 * w) - Math.cos(300 * w)));

  it("has its largest separation at a middle pair, not at the slowest or the fastest", () => {
    expect(rates.map((r) => Number(r.toPrecision(3)))).toEqual([1, 0.1, 0.01, 0.001]);
    const best = separation.indexOf(Math.max(...separation));
    expect(rates[best]).toBeCloseTo(0.01, 12);
    expect(separation[3]).toBeLessThan(0.05);
    expect(separation.map((s) => Number(s.toFixed(3)))).toEqual([0.509, 0.254, 0.574, 0.025]);
  });

  it("keys the option that names that pair", () => {
    const q = c5.checks.find((c) => c.id === "q2")!;
    const keyed = q.options.filter((o) => o.correct);
    expect(keyed).toHaveLength(1);
    expect(keyed[0].md).toContain("rate 0.01");
    expect(keyed[0].md.toLowerCase()).toContain("middle");
    const slowest = q.options.find((o) => o.md.includes("slowest"))!;
    expect(slowest.correct).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";

import { MICRO_CONFIG, initParams, microParamCount, paramList } from "@/modules/learn/lib/micro";
import { PRESETS, countParams, kvBytesPerToken } from "@/modules/learn/lib/param-count";

describe("param-count", () => {
  it.each(PRESETS)("$label reproduces its published total within 0.5 %", (p) => {
    const c = countParams(p.shape);
    expect(Math.abs(c.total - p.published) / p.published).toBeLessThan(0.005);
  });

  it("matches the published totals to the parameter", () => {
    const by = (id: string) => countParams(PRESETS.find((p) => p.id === id)!.shape).total;
    expect(by("llama2-7b")).toBe(6_738_415_616);
    expect(by("mistral-7b")).toBe(7_241_732_096);
    expect(by("llama3-8b")).toBe(8_030_261_248);
    expect(by("qwen3-4b")).toBe(4_022_468_096);
  });

  it("the lines add up to the total, and a tied head adds nothing", () => {
    const c = countParams(PRESETS[3].shape);
    expect(c.lines.reduce((a, l) => a + l.total, 0)).toBe(c.total);
    expect(c.lines.find((l) => l.id === "head")!.total).toBe(0);
    expect(c.embedding).toBe(151936 * 2560);
  });

  it("grouped-query attention shrinks the key and value matrices by heads / kvHeads and nothing else", () => {
    const mha = countParams({ ...PRESETS[1].shape, kvHeads: 32 });
    const gqa = countParams(PRESETS[1].shape);
    const per = (c: ReturnType<typeof countParams>, id: string) => c.lines.find((l) => l.id === id)!.perLayer;
    expect(per(mha, "wk")).toBe(4 * per(gqa, "wk"));
    expect(per(mha, "wq")).toBe(per(gqa, "wq"));
    expect(per(mha, "mlp")).toBe(per(gqa, "mlp"));
  });

  it("the course's micro transformer is counted the same way by both formulas and by its actual arrays", () => {
    const c = countParams({ vocab: 44, hidden: 32, layers: 2, heads: 4, kvHeads: 4, ffn: 64, tied: true });
    expect(c.total).toBe(microParamCount(MICRO_CONFIG));
    expect(c.total).toBe(paramList(initParams(MICRO_CONFIG, 1)).reduce((s, e) => s + e.array.length, 0));
    expect(c.total).toBe(22048);
  });

  it("key-value cache bytes per token: 36 layers, 8 heads of 128, 2 bytes", () => {
    expect(kvBytesPerToken(PRESETS[3].shape, 2)).toBe(147456);
  });
});

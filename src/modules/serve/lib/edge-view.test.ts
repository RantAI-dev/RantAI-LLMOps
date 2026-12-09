import { describe, expect, it } from "vitest";

import { fmtAgo, fmtBytes, fmtDeltaPts, fmtMs, fmtPct, fmtRate, groupBenchmarks, ramCell, type BenchRow } from "@/modules/serve/lib/edge-view";

const GIB = 1024 ** 3;
let n = 0;
function row(over: Partial<BenchRow> & { quant?: string | null; decode?: number; machine?: BenchRow["machine"]; repo?: string; cpuScore?: number; bytes?: number }): BenchRow {
  n++;
  return {
    id: `r${n}`,
    createdAt: over.createdAt ?? 1_000 + n,
    machine: over.machine ?? { kind: "box" },
    model: { label: "Qwen", source: "hf", hfRepo: over.repo ?? "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: `f-${over.quant}.gguf`, quant: over.quant === undefined ? "Q4_K_M" : over.quant, fileBytes: over.bytes ?? null },
    result: { prefillTokS: 100, decodeTokS: over.decode ?? 10, ttftMsApprox: 500, peakRamBytes: GIB, simdTier: "neon", threads: 4, promptTokens: 512, tokens: 128 },
    ...(over.cpuScore !== undefined ? { accuracy: { kind: "classification" as const, dataset: "4 rows", cpuRunId: "a", refRunId: "b", cpuScore: over.cpuScore, refScore: 0.9, metric: "Accuracy" } } : {}),
  };
}

describe("formatting", () => {
  it("formats rates, times, sizes, percentages and the accuracy delta", () => {
    expect(fmtRate(812.44)).toBe("812");
    expect(fmtRate(41.25)).toBe("41.3");
    expect(fmtRate(null)).toBe("—");
    expect(fmtMs(630.2)).toBe("630 ms");
    expect(fmtMs(1700)).toBe("1.70 s");
    expect(fmtBytes(2 * GIB)).toBe("2.0 GiB");
    expect(fmtBytes(400 * 1024 ** 2)).toBe("400 MiB");
    expect(fmtBytes(null)).toBe("—");
    expect(fmtPct(0.8125)).toBe("81.3%");
    expect(fmtDeltaPts(0.8, 0.9)).toBe("−10.0 pts");
    expect(fmtDeltaPts(0.92, 0.9)).toBe("+2.0 pts");
    expect(fmtDeltaPts(0.9, 0.9)).toBe("±0.0 pts");
  });
  it("says how long ago", () => {
    const now = 10_000_000;
    expect(fmtAgo(null, now)).toBe("never");
    expect(fmtAgo(now - 10_000, now)).toBe("just now");
    expect(fmtAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(fmtAgo(now - 3 * 3600_000, now)).toBe("3 h ago");
    expect(fmtAgo(now - 2 * 86400_000, now)).toBe("2 d ago");
  });
});

describe("groupBenchmarks", () => {
  it("puts the quants of one model together, smaller quants first, and marks the fastest and the most accurate", () => {
    const groups = groupBenchmarks([
      row({ quant: "F16", decode: 5, cpuScore: 0.9 }),
      row({ quant: "Q8_0", decode: 8, cpuScore: 0.88 }),
      row({ quant: "Q4_K_M", decode: 14, cpuScore: 0.8 }),
      row({ repo: "other/Model-GGUF", quant: "Q4_K_M", decode: 3 }),
    ]);
    expect(groups).toHaveLength(2);
    const qwen = groups.find((g) => g.key === "Qwen/Qwen2.5-0.5B-Instruct-GGUF")!;
    expect(qwen.rows.map((r) => r.model.quant)).toEqual(["Q4_K_M", "Q8_0", "F16"]);
    expect(qwen.rows.map((r) => r.fastest)).toEqual([true, false, false]);
    expect(qwen.rows.map((r) => r.bestAccuracy)).toEqual([false, false, true]);
    // a lone result is not "the fastest" of anything
    const other = groups.find((g) => g.key === "other/Model-GGUF")!;
    expect(other.rows[0]).toMatchObject({ fastest: false, bestAccuracy: false });
  });

  it("judges fastest only against the same machine, and lists this box first", () => {
    const pi = { kind: "edge" as const, machineId: "m1", name: "Pi" };
    const [g] = groupBenchmarks([
      row({ quant: "Q4_K_M", decode: 2, machine: pi }),
      row({ quant: "Q8_0", decode: 1, machine: pi }),
      row({ quant: "Q4_K_M", decode: 40 }),
      row({ quant: "Q8_0", decode: 20 }),
    ]);
    expect(g.rows.map((r) => [r.machine.kind, r.model.quant, r.fastest])).toEqual([
      ["box", "Q4_K_M", true],
      ["box", "Q8_0", false],
      ["edge", "Q4_K_M", true],
      ["edge", "Q8_0", false],
    ]);
  });

  it("orders groups by their newest result and handles results without a quant", () => {
    const groups = groupBenchmarks([row({ repo: "a/old", createdAt: 1 }), row({ repo: "b/new", createdAt: 9, quant: null })]);
    expect(groups.map((g) => g.key)).toEqual(["b/new", "a/old"]);
    expect(groups[0].rows[0].model.quant).toBeNull();
  });
});

describe("ramCell", () => {
  const base = row({ bytes: GIB });
  it("shows the estimate (weights + working memory) for a new result", () => {
    const c = ramCell({ ...base, result: { ...base.result, peakAnonBytes: 0.15 * GIB, ramNeededBytes: 1.15 * GIB } });
    expect(c.kind).toBe("estimate");
    expect(c.bytes).toBe(1.15 * GIB);
    expect(c.tooltip).toMatch(/weights/);
    expect(c.tooltip).toMatch(/working memory/);
  });
  it("keeps a result stored before v0.59.1 visible, marked as the legacy measured reading", () => {
    const c = ramCell(base); // only peakRamBytes
    expect(c).toMatchObject({ kind: "measured", bytes: GIB });
    expect(c.tooltip).toMatch(/older version/);
  });
  it("has nothing for a pasted result", () => {
    expect(ramCell({ ...base, result: { ...base.result, peakRamBytes: null } })).toMatchObject({ kind: "none", bytes: null });
  });
});

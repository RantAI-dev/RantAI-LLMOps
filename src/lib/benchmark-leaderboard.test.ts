// @vitest-environment node
import { describe, expect, it } from "vitest";

import { buildUnifiedLeaderboard } from "@/lib/benchmark-leaderboard";

describe("unified benchmark leaderboard", () => {
  it("merges lm-eval, cpu-bench, and grounding runs with explicit comparability flags", () => {
    const entries = buildUnifiedLeaderboard({
      evalJobs: [
        {
          id: "j1",
          name: "qwen-arc",
          model: "qwen2.5:3b",
          benchmark: "arc_easy",
          status: "COMPLETED",
          progress: 100,
          scores: [{ type: "acc", score: 0.785, stderr: 0.012 }],
          coverage: 0.25,
          samples: 250,
          dtype: "bfloat16",
          finishedAt: "2026-12-28T10:00:00Z",
        },
      ],
      cpuBenches: [
        {
          id: "c1",
          status: "done",
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
          machine: { kind: "box" },
          model: { label: "Qwen-Q4_K_M", source: "ollama", file: "qwen.gguf", quant: "Q4_K_M", fileBytes: 2_000_000_000 },
          result: {
            prefillTokS: 120,
            decodeTokS: 38.4,
            ttftMsApprox: 95,
            peakRamBytes: 2_500_000_000,
            peakAnonBytes: null,
            ramNeededBytes: null,
            simdTier: "NEON",
            threads: 8,
            promptTokens: 128,
            tokens: 256,
          },
        },
      ],
      groundingRuns: [
        {
          id: "g1",
          model: "qwen2.5:3b",
          engine: "ollama",
          systemPrompt: "",
          maxTokens: 512,
          status: "done",
          createdAt: 1_700_000_010_000,
          updatedAt: 1_700_000_020_000,
          total: 40,
          completed: 40,
          errorCount: 2,
          report: {
            total: 40,
            positives: 20,
            negatives: 20,
            refusalAccuracy: 0.9,
            hallucinationRate: 0.1,
            overRefusalRate: 0.05,
            citationAccuracy: 0.8,
            byJenjang: {},
          },
        },
      ],
      inferenceEvents: [
        {
          ts: 1_700_000_000_000,
          model: "qwen2.5:3b",
          engine: "ollama",
          status: "ok",
          tokens: 100,
          promptTokens: 20,
          completionTokens: 80,
          tokS: 44.2,
          ttftMs: 120,
          totalMs: 1900,
          finishReason: "stop",
        },
      ],
    });

    expect(entries).toHaveLength(3);
    const lm = entries.find((e) => e.source === "lm-eval")!;
    expect(lm.primaryScore).toBe(78.5);
    expect(lm.stderr).toBe(1.2);
    expect(lm.decodeTokS).toBe(44.2);
    expect(lm.comparabilityFlags).toContain("Partial coverage (25%)");

    const cpu = entries.find((e) => e.source === "cpu-bench")!;
    expect(cpu.primaryScore).toBeNull();
    expect(cpu.decodeTokS).toBe(38.4);
    expect(cpu.comparabilityFlags).toContain("Speed only (no accuracy link)");

    const grd = entries.find((e) => e.source === "grounding")!;
    expect(grd.primaryScore).toBe(85);
    expect(grd.comparabilityFlags).toContain("2 request error(s)");
  });
});

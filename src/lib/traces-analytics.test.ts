// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { InferenceEvent } from "@/lib/inference-log-store";
import { computePercentiles, computeTracesAnalytics, parseAnalyticsWindow } from "@/lib/traces-analytics";

describe("traces analytics", () => {
  it("keeps unknown/zero metrics as null instead of fabricating 0", () => {
    const p = computePercentiles([0, -5, NaN, Infinity]);
    expect(p).toEqual({ count: 0, avg: null, p50: null, p95: null, p99: null });
    expect(parseAnalyticsWindow("invalid")).toBe("24h");
    expect(parseAnalyticsWindow("7d")).toBe("7d");
  });

  it("computes exact percentiles, phase split, buckets, and per-model breakdown", () => {
    const now = 1_700_000_000_000;
    const events: InferenceEvent[] = [
      {
        ts: now - 10 * 60_000,
        model: "qwen:latest",
        engine: "ollama",
        status: "ok",
        tokens: 120,
        promptTokens: 20,
        completionTokens: 100,
        tokS: 50,
        ttftMs: 200,
        totalMs: 1200,
        finishReason: "stop",
      },
      {
        ts: now - 5 * 60_000,
        model: "qwen:latest",
        engine: "ollama",
        status: "ok",
        tokens: 240,
        promptTokens: 40,
        completionTokens: 200,
        tokS: 40,
        ttftMs: 400,
        totalMs: 2400,
        finishReason: "stop",
      },
      {
        ts: now - 2 * 60_000,
        model: "ask",
        engine: "vllm",
        status: "error",
        tokens: 0,
        promptTokens: 30,
        completionTokens: 0,
        tokS: 0,
        ttftMs: 0,
        totalMs: 500,
        finishReason: "error",
      },
      {
        // Outside 1h window
        ts: now - 3 * 60 * 60_000,
        model: "old-model",
        engine: "ollama",
        status: "ok",
        tokens: 500,
        promptTokens: 100,
        completionTokens: 400,
        tokS: 10,
        ttftMs: 1000,
        totalMs: 5000,
        finishReason: "stop",
      },
    ];

    const res = computeTracesAnalytics(events, { window: "1h", now });
    expect(res.totalRequests).toBe(3);
    expect(res.okRequests).toBe(2);
    expect(res.errorRequests).toBe(1);
    expect(res.totalTokens).toBe(360);
    expect(res.ttftMs.p50).toBe(200);
    expect(res.ttftMs.p95).toBe(400);
    expect(res.totalMs.avg).toBe(1800);
    expect(res.decodeMs.avg).toBe(1500);
    expect(res.phaseSplit.sampleCount).toBe(2);
    expect(res.phaseSplit.avgPrefillMs).toBe(300);
    expect(res.phaseSplit.avgDecodeMs).toBe(1500);
    expect(res.phaseSplit.prefillShare).toBeCloseTo(300 / 1800, 3);
    expect(res.byModel).toHaveLength(2);
    expect(res.byModel[0].model).toBe("qwen:latest");
    expect(res.byModel[0].requests).toBe(2);
    expect(res.series.length).toBeGreaterThanOrEqual(2);
  });
});

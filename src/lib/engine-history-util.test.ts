import { describe, expect, it } from "vitest";

import { hasEngineLoadData } from "@/lib/engine-history-util";
import type { EngineHistoryPoint } from "@/lib/engine-metrics-history";

const engine = (over: Partial<EngineHistoryPoint["engines"][number]> = {}) => ({
  id: "vllm",
  label: "vLLM",
  running: null,
  waiting: null,
  kvCacheUsage: null,
  prefixCacheHitRate: null,
  outTokS: null,
  avgTtftMs: null,
  ...over,
});
const point = (ts: number, ...engines: ReturnType<typeof engine>[]): EngineHistoryPoint => ({ ts, engines });

describe("hasEngineLoadData", () => {
  it("is false for no snapshots", () => {
    expect(hasEngineLoadData([])).toBe(false);
  });

  it("is false when snapshots exist but every KV%/tok/s is null", () => {
    expect(hasEngineLoadData([point(1, engine()), point(2, engine(), engine({ id: "ollama", label: "Ollama" }))])).toBe(false);
  });

  it("is false when only non-charted fields (queue, TTFT) are numeric", () => {
    expect(hasEngineLoadData([point(1, engine({ running: 1, waiting: 0, avgTtftMs: 120 }))])).toBe(false);
  });

  it("is true when any snapshot has a numeric KV%", () => {
    expect(hasEngineLoadData([point(1, engine()), point(2, engine({ kvCacheUsage: 0.4 }))])).toBe(true);
  });

  it("treats 0 tok/s as a real value", () => {
    expect(hasEngineLoadData([point(1, engine({ outTokS: 0 }))])).toBe(true);
  });

  it("ignores NaN", () => {
    expect(hasEngineLoadData([point(1, engine({ kvCacheUsage: Number.NaN }))])).toBe(false);
  });
});

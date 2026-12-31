import type { EngineHistoryPoint } from "@/lib/engine-metrics-history";

/**
 * True when at least one snapshot carries a numeric KV-cache % or output tok/s
 * for any engine. Snapshots can exist while every value is null (engines
 * stopped, or Ollama which exposes no Prometheus metrics) — charting those
 * would render axes and a legend with no lines.
 */
export function hasEngineLoadData(history: EngineHistoryPoint[]): boolean {
  const isNum = (v: number | null | undefined) => typeof v === "number" && Number.isFinite(v);
  return history.some((p) => p.engines.some((e) => isNum(e.kvCacheUsage) || isNum(e.outTokS)));
}

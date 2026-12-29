/**
 * Bounded in-memory ring buffer of Prometheus `/metrics` snapshots for live
 * Monitoring Analytics charts (KV cache usage, queue depth, output tok/s).
 * Recorded whenever `/api/serve/metrics` scrapes configured engines.
 */
import { DEMO_MODE } from "@/lib/demo";
import type { EngineMetricsReport } from "@/lib/engine-metrics";

export type EngineHistoryPoint = {
  ts: number;
  engines: Array<{
    id: string;
    label: string;
    running: number | null;
    waiting: number | null;
    kvCacheUsage: number | null;
    prefixCacheHitRate: number | null;
    outTokS: number | null;
    avgTtftMs: number | null;
  }>;
};

const MAX_POINTS = 360;
const MIN_INTERVAL_MS = 4000;

const buffer: EngineHistoryPoint[] = [];
const prevGen = new Map<string, { ts: number; tokens: number }>();
let lastRecordTs = 0;

export function recordEngineMetricsSnapshot(ts: number, reports: EngineMetricsReport[]): void {
  if (DEMO_MODE) return;
  if (ts - lastRecordTs < MIN_INTERVAL_MS) return;
  const configured = reports.filter((r) => r.configured);
  if (!configured.length) return;
  lastRecordTs = ts;

  const engines = configured.map((r) => {
    const m = r.metrics;
    let outTokS: number | null = null;
    if (m) {
      const prior = prevGen.get(r.id);
      if (prior && ts > prior.ts) {
        outTokS = Math.round((Math.max(0, m.generationTokens - prior.tokens) / ((ts - prior.ts) / 1000)) * 10) / 10;
      }
      prevGen.set(r.id, { ts, tokens: m.generationTokens });
    }
    return {
      id: r.id,
      label: r.label,
      running: m ? m.running : null,
      waiting: m ? m.waiting : null,
      kvCacheUsage: m ? m.kvCacheUsage : null,
      prefixCacheHitRate: m ? m.prefixCacheHitRate : null,
      outTokS,
      avgTtftMs: m ? m.avgTtftMs : null,
    };
  });

  buffer.push({ ts, engines });
  if (buffer.length > MAX_POINTS) buffer.shift();
}

function demoEngineHistory(now = Date.now()): EngineHistoryPoint[] {
  const out: EngineHistoryPoint[] = [];
  for (let i = 23; i >= 0; i--) {
    const ts = now - i * 5 * 60 * 1000;
    const wave = Math.sin(i * 0.45) * 0.14;
    out.push({
      ts,
      engines: [
        {
          id: "vllm",
          label: "vLLM",
          running: Math.max(0, Math.round(2 + Math.sin(i * 0.6) * 2)),
          waiting: i % 7 === 0 ? 1 : 0,
          kvCacheUsage: Math.round((0.42 + wave) * 100) / 100,
          prefixCacheHitRate: 0.68,
          outTokS: Math.round((48 + Math.cos(i * 0.5) * 14) * 10) / 10,
          avgTtftMs: Math.round(145 + Math.sin(i * 0.4) * 35),
        },
      ],
    });
  }
  return out;
}

export function getEngineMetricsHistory(limit = 120): EngineHistoryPoint[] {
  if (DEMO_MODE) return demoEngineHistory().slice(-limit);
  return buffer.slice(-Math.max(1, Math.min(MAX_POINTS, limit)));
}

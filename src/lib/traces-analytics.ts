/** Pure server-side analytics aggregation over real inference-log events.
 * Missing/unmeasured values remain null (rendered as "—"), never fabricated as 0.
 */
import type { InferenceEvent } from "@/lib/inference-log-store";

export type AnalyticsWindow = "1h" | "24h" | "7d" | "all";

export type PercentileStats = {
  count: number;
  avg: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
};

export type PhaseSplit = {
  sampleCount: number;
  avgPrefillMs: number | null;
  avgDecodeMs: number | null;
  prefillShare: number | null;
  decodeShare: number | null;
};

export type AnalyticsBucket = {
  ts: number;
  requests: number;
  errors: number;
  tokens: number;
  avgTokS: number | null;
  p50TotalMs: number | null;
  p95TotalMs: number | null;
  p50TtftMs: number | null;
};

export type ModelBreakdownRow = {
  engine: string;
  model: string;
  requests: number;
  errors: number;
  errorRate: number;
  totalTokens: number;
  avgTokS: number | null;
  p50TtftMs: number | null;
  p50TotalMs: number | null;
  p95TotalMs: number | null;
};

export type TracesAnalytics = {
  window: AnalyticsWindow;
  totalRequests: number;
  okRequests: number;
  errorRequests: number;
  errorRate: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  ttftMs: PercentileStats;
  totalMs: PercentileStats;
  decodeMs: PercentileStats;
  tokS: PercentileStats;
  phaseSplit: PhaseSplit;
  series: AnalyticsBucket[];
  byModel: ModelBreakdownRow[];
  engines: string[];
  models: string[];
};

const WINDOW_MS: Record<Exclude<AnalyticsWindow, "all">, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

const BUCKET_MS: Record<AnalyticsWindow, number> = {
  "1h": 5 * 60 * 1000,
  "24h": 60 * 60 * 1000,
  "7d": 6 * 60 * 60 * 1000,
  all: 24 * 60 * 60 * 1000,
};

export function parseAnalyticsWindow(raw: string | null): AnalyticsWindow {
  if (raw === "1h" || raw === "24h" || raw === "7d" || raw === "all") return raw;
  return "24h";
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

export function computePercentiles(nums: number[], roundInt = false): PercentileStats {
  const valid = nums.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!valid.length) return { count: 0, avg: null, p50: null, p95: null, p99: null };
  const fmt = (v: number | null) => (v === null ? null : roundInt ? Math.round(v) : round1(v));
  const avg = valid.reduce((s, n) => s + n, 0) / valid.length;
  return {
    count: valid.length,
    avg: fmt(avg),
    p50: fmt(percentile(valid, 0.5)),
    p95: fmt(percentile(valid, 0.95)),
    p99: fmt(percentile(valid, 0.99)),
  };
}

export function computeTracesAnalytics(
  allEvents: InferenceEvent[],
  opts: { window?: AnalyticsWindow; engine?: string; model?: string; now?: number } = {}
): TracesAnalytics {
  const window = opts.window ?? "24h";
  const now = opts.now ?? Date.now();
  const cutoff = window === "all" ? 0 : now - WINDOW_MS[window];

  const engines = [...new Set(allEvents.map((e) => e.engine || "unknown"))].sort();
  const models = [...new Set(allEvents.map((e) => e.model || "—"))].sort();

  const events = allEvents.filter((e) => {
    if (e.ts < cutoff) return false;
    if (opts.engine && opts.engine !== "all" && (e.engine || "unknown") !== opts.engine) return false;
    if (opts.model && opts.model !== "all" && (e.model || "—") !== opts.model) return false;
    return true;
  });

  const ok = events.filter((e) => e.status === "ok");
  const errorRequests = events.length - ok.length;
  const totalTokens = ok.reduce((s, e) => s + (e.tokens > 0 ? e.tokens : 0), 0);
  const promptTokens = ok.reduce((s, e) => s + (e.promptTokens > 0 ? e.promptTokens : 0), 0);
  const completionTokens = ok.reduce((s, e) => s + (e.completionTokens > 0 ? e.completionTokens : 0), 0);

  const ttftVals = ok.map((e) => e.ttftMs).filter((n) => n > 0);
  const totalVals = ok.map((e) => e.totalMs).filter((n) => n > 0);
  const tokSVals = ok.map((e) => e.tokS).filter((n) => n > 0);
  const phasePairs = ok
    .filter((e) => e.ttftMs > 0 && e.totalMs > 0 && e.totalMs >= e.ttftMs)
    .map((e) => ({ prefill: e.ttftMs, decode: e.totalMs - e.ttftMs }));
  const decodeVals = phasePairs.map((p) => p.decode).filter((n) => n > 0);

  let phaseSplit: PhaseSplit = {
    sampleCount: 0,
    avgPrefillMs: null,
    avgDecodeMs: null,
    prefillShare: null,
    decodeShare: null,
  };
  if (phasePairs.length) {
    const sumPrefill = phasePairs.reduce((s, p) => s + p.prefill, 0);
    const sumDecode = phasePairs.reduce((s, p) => s + p.decode, 0);
    const sumTotal = sumPrefill + sumDecode;
    phaseSplit = {
      sampleCount: phasePairs.length,
      avgPrefillMs: Math.round(sumPrefill / phasePairs.length),
      avgDecodeMs: Math.round(sumDecode / phasePairs.length),
      prefillShare: sumTotal > 0 ? Math.round((sumPrefill / sumTotal) * 1000) / 1000 : null,
      decodeShare: sumTotal > 0 ? Math.round((sumDecode / sumTotal) * 1000) / 1000 : null,
    };
  }

  // Time-series buckets
  const step = BUCKET_MS[window];
  const bucketMap = new Map<number, InferenceEvent[]>();
  for (const e of events) {
    const b = Math.floor(e.ts / step) * step;
    const list = bucketMap.get(b);
    if (list) list.push(e);
    else bucketMap.set(b, [e]);
  }
  const series: AnalyticsBucket[] = [...bucketMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(-96)
    .map(([ts, list]) => {
      const okList = list.filter((e) => e.status === "ok");
      const totStats = computePercentiles(
        okList.map((e) => e.totalMs),
        true
      );
      const ttftStats = computePercentiles(
        okList.map((e) => e.ttftMs),
        true
      );
      const speedStats = computePercentiles(
        okList.map((e) => e.tokS),
        false
      );
      return {
        ts,
        requests: list.length,
        errors: list.length - okList.length,
        tokens: okList.reduce((s, e) => s + (e.tokens > 0 ? e.tokens : 0), 0),
        avgTokS: speedStats.avg,
        p50TotalMs: totStats.p50,
        p95TotalMs: totStats.p95,
        p50TtftMs: ttftStats.p50,
      };
    });

  // Per (engine, model) breakdown
  const modelMap = new Map<string, InferenceEvent[]>();
  for (const e of events) {
    const key = `${e.engine || "unknown"}\0${e.model || "—"}`;
    const list = modelMap.get(key);
    if (list) list.push(e);
    else modelMap.set(key, [e]);
  }
  const byModel: ModelBreakdownRow[] = [...modelMap.entries()]
    .map(([key, list]) => {
      const [engine, model] = key.split("\0");
      const okList = list.filter((e) => e.status === "ok");
      const ttft = computePercentiles(
        okList.map((e) => e.ttftMs),
        true
      );
      const tot = computePercentiles(
        okList.map((e) => e.totalMs),
        true
      );
      const spd = computePercentiles(
        okList.map((e) => e.tokS),
        false
      );
      return {
        engine,
        model,
        requests: list.length,
        errors: list.length - okList.length,
        errorRate: list.length ? (list.length - okList.length) / list.length : 0,
        totalTokens: okList.reduce((s, e) => s + (e.tokens > 0 ? e.tokens : 0), 0),
        avgTokS: spd.avg,
        p50TtftMs: ttft.p50,
        p50TotalMs: tot.p50,
        p95TotalMs: tot.p95,
      };
    })
    .sort((a, b) => b.requests - a.requests);

  return {
    window,
    totalRequests: events.length,
    okRequests: ok.length,
    errorRequests,
    errorRate: events.length ? errorRequests / events.length : 0,
    totalTokens,
    promptTokens,
    completionTokens,
    ttftMs: computePercentiles(ttftVals, true),
    totalMs: computePercentiles(totalVals, true),
    decodeMs: computePercentiles(decodeVals, true),
    tokS: computePercentiles(tokSVals, false),
    phaseSplit,
    series,
    byModel,
    engines,
    models,
  };
}

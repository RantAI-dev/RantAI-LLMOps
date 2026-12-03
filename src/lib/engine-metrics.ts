/**
 * Live load of the engines with `capabilities.metrics` (vLLM, SGLang, Peregrine), read from their Prometheus
 * `/metrics` endpoint (both expose one at the server root; SGLang needs
 * `--enable-metrics`, which the managed container sets). Ollama has none.
 *
 * Counters are totals since the engine started; the UI turns two snapshots into
 * rates (output tokens per second). Metric names were checked against the box's
 * vLLM 0.11+ and SGLang builds (2026-11-01).
 */
import { ENGINES, METRICS_ENGINES, type MetricsEngineId } from "@/lib/engine-catalog";
import { resolveEngine } from "@/lib/inference-engines";

/** Sum of every sample per metric name (labels ignored): one engine, so one series per gauge. */
export function parsePrometheus(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const brace = line.indexOf("{");
    const space = line.lastIndexOf(" ");
    if (space < 0) continue;
    const name = brace >= 0 && brace < space ? line.slice(0, brace) : line.slice(0, line.indexOf(" "));
    const value = Number(line.slice(space + 1));
    if (!name || !Number.isFinite(value)) continue;
    out.set(name, (out.get(name) ?? 0) + value);
  }
  return out;
}

export type EngineMetrics = {
  /** Requests being generated now. */
  running: number;
  /** Requests waiting for a slot. */
  waiting: number;
  /** Share of the KV cache in use, 0–1. */
  kvCacheUsage: number | null;
  /** Totals since the engine started. */
  requests: number;
  /** Null when the engine does not count prompt tokens (Peregrine). */
  promptTokens: number | null;
  generationTokens: number;
  /** Averages since the engine started. */
  avgTtftMs: number | null;
  avgLatencyMs: number | null;
  /** Share of prompt tokens served from the prefix cache, 0–1. */
  prefixCacheHitRate: number | null;
  /** SGLang's LoRA memory pool. */
  loraSlots: { used: number; total: number } | null;
};

const ratio = (num: number | undefined, den: number | undefined): number | null =>
  num !== undefined && den ? num / den : null;

/**
 * Where each field of EngineMetrics comes from, per engine. Sums and counts are
 * Prometheus histogram `_sum` / `_count` pairs; `ratio` pairs are numerator /
 * denominator. Adding an engine with `/metrics` = one entry here.
 */
type MetricNames = {
  running: string;
  waiting: string;
  /** First name present wins (engines rename metrics between versions). */
  kvCacheUsage?: string[];
  requests: string;
  promptTokens?: string;
  generationTokens: string;
  ttft?: [sum: string, count: string];
  latency?: [sum: string, count: string];
  prefixCacheHit?: [num: string, den: string];
  loraSlots?: [used: string, total: string];
};

const METRIC_NAMES: Record<MetricsEngineId, MetricNames> = {
  vllm: {
    running: "vllm:num_requests_running",
    waiting: "vllm:num_requests_waiting",
    // Renamed from gpu_cache_usage_perc in newer vLLM; both are a 0–1 share despite the name.
    kvCacheUsage: ["vllm:kv_cache_usage_perc", "vllm:gpu_cache_usage_perc"],
    requests: "vllm:e2e_request_latency_seconds_count",
    promptTokens: "vllm:prompt_tokens_total",
    generationTokens: "vllm:generation_tokens_total",
    ttft: ["vllm:time_to_first_token_seconds_sum", "vllm:time_to_first_token_seconds_count"],
    latency: ["vllm:e2e_request_latency_seconds_sum", "vllm:e2e_request_latency_seconds_count"],
    prefixCacheHit: ["vllm:prefix_cache_hits_total", "vllm:prefix_cache_queries_total"],
  },
  sglang: {
    running: "sglang:num_running_reqs",
    waiting: "sglang:num_queue_reqs",
    kvCacheUsage: ["sglang:token_usage"],
    requests: "sglang:e2e_request_latency_seconds_count",
    promptTokens: "sglang:prompt_tokens_total",
    generationTokens: "sglang:generation_tokens_total",
    ttft: ["sglang:time_to_first_token_seconds_sum", "sglang:time_to_first_token_seconds_count"],
    latency: ["sglang:e2e_request_latency_seconds_sum", "sglang:e2e_request_latency_seconds_count"],
    prefixCacheHit: ["sglang:cached_tokens_total", "sglang:prompt_tokens_total"],
    loraSlots: ["sglang:lora_pool_slots_used", "sglang:lora_pool_slots_total"],
  },
  // Peregrine exposes llama-server's queue gauges plus its own counters; it has no KV-cache share,
  // prompt-token count or latency histograms, so those read as unknown (checked against v0.4.1,
  // crates/peregrine-server/src/lib.rs `metrics`).
  peregrine: {
    running: "llamacpp:requests_processing",
    waiting: "llamacpp:requests_deferred",
    requests: "peregrine_requests_total",
    generationTokens: "peregrine_tokens_predicted_total",
  },
};

/** The fields the UI shows, from one `/metrics` scrape. */
export function summarizeMetrics(engine: MetricsEngineId, m: Map<string, number>): EngineMetrics {
  const names = METRIC_NAMES[engine];
  const g = (k: string) => m.get(k);
  const n = (k: string) => m.get(k) ?? 0;
  const ms = (pair?: [string, string]) => {
    if (!pair) return null;
    const r = ratio(g(pair[0]), g(pair[1]));
    return r === null ? null : Math.round(r * 1000);
  };
  const loraTotal = names.loraSlots ? g(names.loraSlots[1]) : undefined;
  return {
    running: n(names.running),
    waiting: n(names.waiting),
    kvCacheUsage: names.kvCacheUsage?.map(g).find((v) => v !== undefined) ?? null,
    requests: n(names.requests),
    promptTokens: names.promptTokens ? n(names.promptTokens) : null,
    generationTokens: n(names.generationTokens),
    avgTtftMs: ms(names.ttft),
    avgLatencyMs: ms(names.latency),
    prefixCacheHitRate: names.prefixCacheHit ? ratio(g(names.prefixCacheHit[0]), g(names.prefixCacheHit[1])) : null,
    loraSlots: names.loraSlots && loraTotal ? { used: n(names.loraSlots[0]), total: loraTotal } : null,
  };
}

export type EngineMetricsReport = {
  id: MetricsEngineId;
  label: string;
  configured: boolean;
  reachable: boolean;
  metrics: EngineMetrics | null;
  error?: string;
};

/** Scrape one engine. Never throws: an unreachable engine reports reachable=false. */
export async function scrapeEngineMetrics(id: MetricsEngineId): Promise<EngineMetricsReport> {
  const engine = resolveEngine(id);
  const base = { id, label: engine.label, configured: engine.configured };
  if (!engine.configured) return { ...base, reachable: false, metrics: null };
  const root = engine.v1BaseUrl.replace(/\/v1\/?$/, "");
  try {
    const res = await fetch(`${root}/metrics`, { headers: engine.headers, signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      const tip = ENGINES[id].metricsNotFoundHint;
      const hint = res.status === 404 && tip ? ` (${tip})` : "";
      return { ...base, reachable: true, metrics: null, error: `/metrics returned ${res.status}${hint}` };
    }
    return { ...base, reachable: true, metrics: summarizeMetrics(id, parsePrometheus(await res.text())) };
  } catch (err) {
    return { ...base, reachable: false, metrics: null, error: err instanceof Error ? err.message : "unreachable" };
  }
}

/** Scrape every engine that has a metrics mapping, in display order. */
export function scrapeAllEngineMetrics(): Promise<EngineMetricsReport[]> {
  return Promise.all(METRICS_ENGINES.map(scrapeEngineMetrics));
}

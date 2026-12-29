import { scrapeAllEngineMetrics } from "@/lib/engine-metrics";
import { recordEngineMetricsSnapshot } from "@/lib/engine-metrics-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — live load of the configured vLLM / SGLang engines from their Prometheus
 * `/metrics` (queue, KV cache, tokens, latency). Only configured engines are
 * returned; Ollama exposes no metrics. The Traces page polls this.
 */
export async function GET() {
  const ts = Date.now();
  const all = await scrapeAllEngineMetrics();
  recordEngineMetricsSnapshot(ts, all);
  const engines = all.filter((e) => e.configured);
  return Response.json({ ts, engines });
}

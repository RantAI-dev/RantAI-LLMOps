import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { ENGINES } from "@/lib/engine-catalog";
import { scrapeAllEngineMetrics } from "@/lib/engine-metrics";
import { recordEngineMetricsSnapshot } from "@/lib/engine-metrics-history";
import { listEngines } from "@/lib/inference-engines";
import { listLoadedOllamaModels, type LoadedOllamaModel } from "@/lib/ollama";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type ConsoleEngineRow = {
  id: string;
  label: string;
  blurb: string;
  configured: boolean;
  available: boolean;
  baseModel: string | null;
  capabilities: {
    lora: boolean;
    reportsVision: boolean;
    gguf: boolean;
    metrics: boolean;
  };
  loaded: string | null;
  loadedModels: Array<{
    name: string;
    sizeBytes: number | null;
    sizeVramBytes: number | null;
    contextLength: number | null;
    expiresAt: string | null;
  }>;
  availableModels: Array<{
    id: string;
    name: string;
    isGguf: boolean;
    root: string | null;
    parent: string | null;
    contextLength: number | null;
    vision: boolean | null;
  }>;
  metrics: {
    running: number;
    waiting: number;
    kvCacheUsage: number | null;
    prefixCacheHitRate: number | null;
    requests: number;
    promptTokens: number | null;
    generationTokens: number;
    avgTtftMs: number | null;
    avgLatencyMs: number | null;
    loraSlots: { used: number; total: number } | null;
  } | null;
  metricsError: string | null;
};

/**
 * Read-only runtime console snapshot grouping active inference engines, loaded
 * models (including Ollama VRAM & context budget), available adapters, and live
 * Prometheus metrics — authenticated behind LLMOps's own BFF boundary.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const ts = Date.now();
  const [engines, loadedOllama, metricsReports] = await Promise.all([
    listEngines(),
    DEMO_MODE ? Promise.resolve<LoadedOllamaModel[]>([]) : listLoadedOllamaModels(),
    scrapeAllEngineMetrics(),
  ]);
  recordEngineMetricsSnapshot(ts, metricsReports);

  const metricsById = new Map<string, (typeof metricsReports)[number]>(
    metricsReports.map((m) => [m.id, m])
  );
  const rows: ConsoleEngineRow[] = engines.map((e) => {
    const desc = ENGINES[e.id];
    const rep = metricsById.get(e.id);
    const loadedModels =
      e.id === "ollama"
        ? loadedOllama.map((m) => ({
            name: m.name,
            sizeBytes: m.sizeBytes || null,
            sizeVramBytes: m.sizeVramBytes || null,
            contextLength: m.contextLength,
            expiresAt: m.expiresAt,
          }))
        : e.available
          ? e.models.map((m) => ({
              name: m.id,
              sizeBytes: null,
              sizeVramBytes: null,
              contextLength: m.contextLength ?? null,
              expiresAt: null,
            }))
          : [];

    return {
      id: e.id,
      label: desc.label,
      blurb: desc.blurb,
      configured: e.configured,
      available: e.available,
      baseModel: e.baseModel,
      capabilities: desc.capabilities,
      loaded: e.loaded,
      loadedModels,
      availableModels: e.models.map((m) => ({
        id: m.id,
        name: m.name,
        isGguf: m.isGguf,
        root: m.root ?? null,
        parent: m.parent ?? null,
        contextLength: m.contextLength ?? null,
        vision: m.vision ?? null,
      })),
      metrics: rep?.metrics ?? null,
      metricsError: rep?.error ?? null,
    };
  });

  return Response.json(
    { ts, engines: rows, sample: DEMO_MODE },
    { headers: { "Cache-Control": "no-store" } }
  );
}

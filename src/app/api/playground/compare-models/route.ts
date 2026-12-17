import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { buildCompareCandidates } from "@/lib/compare-candidates";
import { DEMO_MODE } from "@/lib/demo";
import { demoCompareCandidates } from "@/lib/demo/compare";
import { listEngines } from "@/lib/inference-engines";
import { listLoadedOllamaModels, listOllamaModels } from "@/lib/ollama";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The models the Playground's Compare tab may use: those serving right now. vLLM, SGLang and
 * Peregrine list what they serve; Ollama only what is in memory (`/api/ps`), minus embedding-only
 * models. Compare never loads a model, so nothing here costs GPU memory.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return Response.json({ models: demoCompareCandidates(), sample: true });

  const engines = await listEngines();
  const ollamaUp = engines.some((e) => e.id === "ollama" && e.available);
  const [loaded, installed] = ollamaUp
    ? await Promise.all([listLoadedOllamaModels(), listOllamaModels()])
    : [[], []];
  const embeddingOnly = installed
    .filter((m) => m.capabilities.length > 0 && m.capabilities.every((c) => c === "embedding"))
    .map((m) => m.id);
  return Response.json({
    models: buildCompareCandidates(
      engines,
      loaded.map((m) => m.name),
      embeddingOnly,
    ),
  });
}

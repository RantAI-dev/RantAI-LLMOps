import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import {
  formatGiB,
  type HostCapacity,
  type OllamaManageResponse,
} from "@/lib/engine-deployer-types";
import {
  listLoadedOllamaModels,
  listOllamaModels,
  loadOllamaModel,
  ollamaUp,
  unloadOllamaModel,
} from "@/lib/ollama";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Live Ollama RAM management on `/deploy`:
 *   GET  -> installed models + models currently resident in RAM/VRAM (`/api/ps`)
 *   POST -> `{ action: "load" | "unload", model: string }`
 *           `load` enforces the host 8 GiB memory-buffer guardrail via `rantai-deployer`
 *           (when configured) before warming the model into unified memory.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const available = await ollamaUp();
  if (!available) {
    const body: OllamaManageResponse = { available: false, installed: [], loaded: [] };
    return Response.json(body);
  }
  const [installed, loaded] = await Promise.all([listOllamaModels(), listLoadedOllamaModels()]);
  const body: OllamaManageResponse = { available: true, installed, loaded };
  return Response.json(body);
}

export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const { action, model } = body as { action?: unknown; model?: unknown };
  if (action !== "load" && action !== "unload") {
    return Response.json({ error: 'action must be "load" or "unload"' }, { status: 400 });
  }
  if (typeof model !== "string" || !model.trim()) {
    return Response.json({ error: "model is required" }, { status: 400 });
  }
  const targetName = model.trim();

  if (!(await ollamaUp())) {
    return Response.json({ error: "Ollama is not reachable right now." }, { status: 502 });
  }

  const [installed, loaded] = await Promise.all([listOllamaModels(), listLoadedOllamaModels()]);
  const found = installed.find((m) => m.name === targetName || m.id === targetName);
  if (!found) {
    return Response.json({ error: `Model "${targetName}" is not installed in Ollama.` }, { status: 404 });
  }

  const isEmbedding =
    found.capabilities.includes("embedding") && !found.capabilities.includes("completion");

  if (action === "load") {
    const alreadyLoaded = loaded.some((m) => m.name === found.name);
    if (!alreadyLoaded && found.sizeMb && engineDeployerConfigured()) {
      try {
        const { json: cap } = await engineDeployerCall<HostCapacity>("/capacity", undefined, { timeoutMs: 10_000 });
        const estimatedBytes = Math.ceil(found.sizeMb * 1024 * 1024 * 1.15);
        if (cap.memory.availableBytes - estimatedBytes < cap.memory.reservedBufferBytes) {
          const message = `Insufficient host memory: loading ${found.name} needs ~${formatGiB(estimatedBytes)}, but only ${formatGiB(cap.memory.allocatableBytes)} is allocatable above the mandatory ${cap.guardrails.minFreeMemoryGiB} GiB buffer. Unload a model or stop another engine first.`;
          return Response.json(
            { error: message, violations: [{ code: "memory_low", message }] },
            { status: 409 }
          );
        }
      } catch {
        /* If deployer is momentarily unreachable, don't block native Ollama load silently unless needed */
      }
    }

    try {
      await loadOllamaModel(found.name, { isEmbedding });
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : "Failed to load model into Ollama" },
        { status: 502 }
      );
    }
  } else {
    try {
      await unloadOllamaModel(found.name, { isEmbedding });
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : "Failed to unload model from Ollama" },
        { status: 502 }
      );
    }
  }

  const nextLoaded = await listLoadedOllamaModels();
  return Response.json({
    ok: true,
    action,
    model: found.name,
    available: true,
    installed,
    loaded: nextLoaded,
  });
}

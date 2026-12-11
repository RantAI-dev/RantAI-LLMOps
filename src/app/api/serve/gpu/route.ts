import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import { isGpuEngineId, type GpuEngineDeployStatus } from "@/lib/engine-deployer-types";
import { getHfToken } from "@/lib/settings-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Unified GPU inference engine (vLLM & SGLang) deploy / switch status & trigger
 * via `rantai-deployer`.
 *
 * GET  /api/serve/gpu?engine=vllm|sglang -> `{ configured, status }`
 * POST /api/serve/gpu                    -> `{ engine, baseModel, servedName, gpuUtil, maxModelLen, quant, estimatedParamsBillions }`
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const engine = req.nextUrl.searchParams.get("engine")?.trim() ?? "";
  if (!isGpuEngineId(engine)) {
    return Response.json({ error: 'engine query param must be "vllm" or "sglang"' }, { status: 400 });
  }
  if (!engineDeployerConfigured()) {
    return Response.json({ configured: false, status: null });
  }

  try {
    const path = engine === "vllm" ? "/engines/vllm/status" : "/engines/sglang/status";
    const { json } = await engineDeployerCall<GpuEngineDeployStatus>(path, undefined, { timeoutMs: 10_000 });
    return Response.json({ configured: true, status: json });
  } catch (err) {
    return Response.json(
      {
        configured: true,
        status: null,
        error: err instanceof Error ? err.message : "Could not reach deployer",
      },
      { status: err instanceof DeployerClientError ? err.status : 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoVllmStatus());
  if (!engineDeployerConfigured()) {
    return Response.json(
      { error: "Deploying vLLM/SGLang models requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  const engine = typeof b.engine === "string" ? b.engine.trim() : "";
  if (!isGpuEngineId(engine)) {
    return Response.json({ error: 'engine must be "vllm" or "sglang"' }, { status: 400 });
  }

  const hfToken = (await getHfToken()) || undefined;
  const payload = {
    baseModel: b.baseModel,
    servedName: b.servedName,
    gpuUtil: b.gpuUtil,
    maxModelLen: b.maxModelLen,
    quant: b.quant,
    estimatedParamsBillions: b.estimatedParamsBillions,
    ...(hfToken ? { hfToken } : {}),
  };

  try {
    const path = engine === "vllm" ? "/engines/vllm/deploy" : "/engines/sglang/deploy";
    const { status, json } = await engineDeployerCall<GpuEngineDeployStatus>(path, payload, { timeoutMs: 30_000 });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json(
        { error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) },
        { status: err.status }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : `${engine} deploy failed` },
      { status: 500 }
    );
  }
}

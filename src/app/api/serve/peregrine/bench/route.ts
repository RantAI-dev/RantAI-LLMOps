import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readJsonObject } from "@/lib/api-json";
import type { PeregrineBenchStatus } from "@/lib/cpu-bench";
import { persistFinishedBench } from "@/lib/cpu-bench-store";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import { isExportQuant } from "@/lib/export-names";
import { fetchTrainingJob, fineTuneTag } from "@/lib/finetune";
import { logServerError } from "@/lib/log";
import { getHfToken } from "@/lib/settings-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * CPU benchmark of a GGUF with Peregrine, run by `rantai-deployer`.
 *
 * GET  -> `{ configured, status, savedId }`: the deployer's latest benchmark status. When it is a finished
 *         result, it is kept in the benchmark history here (once: the id comes from its start time and file), so
 *         a result is not lost when the tab was closed, as long as one GET follows the end.
 * POST -> `{ source: "hf" | "finetune" | "served", ... }`. `hf`: hfRepo + hfFile (the saved HF token is added
 *         here). `finetune`: fineTuneJobId + quant (the export tag is resolved here from the job). The deployer
 *         enforces the guardrails and answers 202, or 409 / 404 / 422 with the reason.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (!engineDeployerConfigured()) return Response.json({ configured: false, status: null, savedId: null });
  try {
    const { json } = await engineDeployerCall<PeregrineBenchStatus>("/engines/peregrine/bench/status", undefined, { timeoutMs: 10_000 });
    let savedId: string | null = null;
    try {
      savedId = (await persistFinishedBench(json))?.id ?? null;
    } catch (err) {
      logServerError("peregrine bench: keeping the result", err);
    }
    return Response.json({ configured: true, status: json, savedId });
  } catch (err) {
    return Response.json(
      { configured: true, status: null, savedId: null, error: err instanceof Error ? err.message : "Could not reach deployer" },
      { status: err instanceof DeployerClientError ? err.status : 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoBenchStatus());
  if (!engineDeployerConfigured()) {
    return Response.json({ error: "Benchmarking needs rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." }, { status: 503 });
  }
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;

  const common = { threads: b.threads, promptTokens: b.promptTokens, tokens: b.tokens };
  let payload: Record<string, unknown>;
  if (b.source === "hf") {
    const hfToken = (await getHfToken()) || undefined;
    payload = { source: "hf", hfRepo: b.hfRepo, hfFile: b.hfFile, fileSizeBytes: b.fileSizeBytes, ...(hfToken ? { hfToken } : {}), ...common };
  } else if (b.source === "finetune") {
    const id = typeof b.fineTuneJobId === "string" || typeof b.fineTuneJobId === "number" ? String(b.fineTuneJobId) : "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "fineTuneJobId is invalid" }, { status: 400 });
    if (!isExportQuant(b.quant)) return Response.json({ error: "quant must be one of q8_0, f16, bf16, q4_k_m, q5_k_m" }, { status: 400 });
    const job = await fetchTrainingJob(id);
    if (!job) return Response.json({ error: `Fine-tune job ${id} not found` }, { status: 404 });
    if (!["COMPLETE", "COMPLETED"].includes(job.status.toUpperCase())) {
      return Response.json({ error: `Fine-tune job ${id} has not finished (${job.status})` }, { status: 409 });
    }
    if (job.kind) {
      return Response.json({ error: `A ${job.kind === "tts" ? "text-to-speech" : job.kind === "asr" ? "speech-recognition" : job.kind} fine-tune cannot run on Peregrine; only text chat models can.` }, { status: 422 });
    }
    payload = { source: "finetune", fineTuneTag: fineTuneTag(job.name, job.id), quant: b.quant, ...common };
  } else if (b.source === "served") {
    payload = { source: "served", ...common };
  } else {
    return Response.json({ error: "source must be hf, finetune or served" }, { status: 400 });
  }

  try {
    const { status, json } = await engineDeployerCall<PeregrineBenchStatus>("/engines/peregrine/bench", payload, { timeoutMs: 60_000 });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json({ error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) }, { status: err.status });
    }
    return Response.json({ error: err instanceof Error ? err.message : "Benchmark failed to start" }, { status: 500 });
  }
}

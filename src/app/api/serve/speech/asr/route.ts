import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { AsrDeployStatus } from "@/lib/engine-deployer-types";
import { fetchTrainingJob } from "@/lib/finetune";
import { getHfToken } from "@/lib/settings-store";
import { locateTrainedSpeechModels } from "@/lib/trained-speech-models";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Speech recognition engine (`rantai-asr`, vLLM serving Whisper) through `rantai-deployer`.
 *
 * GET  -> `{ configured, status }`
 * POST -> `{ source: "hf", model, servedName?, gpuUtil? }` or `{ source: "finetune", fineTuneJobId, servedName?, gpuUtil? }`.
 *         The deployer enforces the guardrails before it answers 202. The Hugging Face token is added here, on the
 *         server, and is never returned.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (!engineDeployerConfigured()) return Response.json({ configured: false, status: null });
  try {
    const { json } = await engineDeployerCall<AsrDeployStatus>("/engines/asr/status", undefined, { timeoutMs: 10_000 });
    return Response.json({ configured: true, status: json });
  } catch (err) {
    return Response.json(
      { configured: true, status: null, error: err instanceof Error ? err.message : "Could not reach the deployer" },
      { status: err instanceof DeployerClientError ? err.status : 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoAsrStatus());
  if (!engineDeployerConfigured()) {
    return Response.json({ error: "Deploying a speech model requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  const b = body as Record<string, unknown>;

  let model: string;
  let hfToken: string | undefined;
  if (b.source === "finetune") {
    const id = typeof b.fineTuneJobId === "string" || typeof b.fineTuneJobId === "number" ? String(b.fineTuneJobId) : "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "fineTuneJobId is invalid" }, { status: 400 });
    const job = await fetchTrainingJob(id);
    if (!job) return Response.json({ error: `Fine-tune job ${id} not found` }, { status: 404 });
    if (job.kind !== "asr") {
      return Response.json({ error: `Job ${id} is not a speech-recognition fine-tune.` }, { status: 400 });
    }
    if (!["COMPLETE", "COMPLETED"].includes(job.status.toUpperCase())) {
      return Response.json({ error: `Fine-tune job ${id} has not finished (${job.status})` }, { status: 409 });
    }
    const located = await locateTrainedSpeechModels();
    // A failed look is not "no model": say why it failed so the user does not retrain a model that is on disk.
    if (located.error) return Response.json({ error: located.error }, { status: 502 });
    const found = located.models.find((m) => m.kind === "asr" && m.jobId === id);
    if (!found) {
      return Response.json({ error: `Job ${id} has no speech model saved (no rantai_speech.json). Did the training finish without errors?` }, { status: 400 });
    }
    model = found.path;
  } else if (b.source === "hf") {
    model = typeof b.model === "string" ? b.model.trim() : "";
    if (!model) return Response.json({ error: "`model` is required" }, { status: 400 });
    hfToken = (await getHfToken()) || undefined;
  } else {
    return Response.json({ error: '`source` must be "hf" or "finetune"' }, { status: 400 });
  }

  const payload = {
    model,
    servedName: b.servedName,
    gpuUtil: b.gpuUtil,
    ...(hfToken ? { hfToken } : {}),
  };
  try {
    const { status, json } = await engineDeployerCall<AsrDeployStatus>("/engines/asr/deploy", payload, { timeoutMs: 30_000 });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json({ error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) }, { status: err.status });
    }
    return Response.json({ error: err instanceof Error ? err.message : "Speech engine deploy failed" }, { status: 500 });
  }
}

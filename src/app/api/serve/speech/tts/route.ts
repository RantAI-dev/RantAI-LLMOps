import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import { TTS_MAX_MODELS, type TtsDeployStatus } from "@/lib/engine-deployer-types";
import { fetchTrainingJob } from "@/lib/finetune";
import { getHfToken } from "@/lib/settings-store";
import { locateTrainedSpeechModels } from "@/lib/trained-speech-models";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HF_ID_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Text-to-speech engine (`rantai-tts`, a small Python server on the CPU) through `rantai-deployer`.
 *
 * GET  -> `{ configured, status }`
 * POST -> `{ models: [ { source: "hf", model, servedName? } | { source: "finetune", fineTuneJobId, servedName? } ], device? }`
 *         (one to three models, served side by side). The deployer enforces the guardrails before it answers 202.
 *         The Hugging Face token is added here, on the server, and is never returned.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (!engineDeployerConfigured()) return Response.json({ configured: false, status: null });
  try {
    const { json } = await engineDeployerCall<TtsDeployStatus>("/engines/tts/status", undefined, { timeoutMs: 10_000 });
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
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoTtsStatus());
  if (!engineDeployerConfigured()) {
    return Response.json({ error: "Deploying a text-to-speech model requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.models) || b.models.length < 1) return Response.json({ error: "`models` must list at least one model" }, { status: 400 });
  if (b.models.length > TTS_MAX_MODELS) return Response.json({ error: `At most ${TTS_MAX_MODELS} models can be served at once` }, { status: 400 });

  const models: { model: string; servedName: unknown }[] = [];
  let anyHub = false;
  let located: Awaited<ReturnType<typeof locateTrainedSpeechModels>> | null = null;
  for (const item of b.models) {
    const m = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    if (m.source === "finetune") {
      const id = typeof m.fineTuneJobId === "string" || typeof m.fineTuneJobId === "number" ? String(m.fineTuneJobId) : "";
      if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "fineTuneJobId is invalid" }, { status: 400 });
      const job = await fetchTrainingJob(id);
      if (!job) return Response.json({ error: `Fine-tune job ${id} not found` }, { status: 404 });
      if (job.kind !== "tts") return Response.json({ error: `Job ${id} is not a text-to-speech fine-tune.` }, { status: 400 });
      if (!["COMPLETE", "COMPLETED"].includes(job.status.toUpperCase())) {
        return Response.json({ error: `Fine-tune job ${id} has not finished (${job.status})` }, { status: 409 });
      }
      located ??= await locateTrainedSpeechModels();
      // A failed look is not "no model": say why it failed so the user does not retrain a model that is on disk.
      if (located.error) return Response.json({ error: located.error }, { status: 502 });
      const found = located.models.find((x) => x.kind === "tts" && x.jobId === id);
      if (!found) {
        return Response.json({ error: `Job ${id} has no voice model saved (no rantai_speech.json). Did the training finish without errors?` }, { status: 400 });
      }
      models.push({ model: found.path, servedName: m.servedName ?? `tts-${id.slice(0, 8)}` });
    } else if (m.source === "hf") {
      const model = typeof m.model === "string" ? m.model.trim() : "";
      if (!model) return Response.json({ error: "`model` is required" }, { status: 400 });
      if (!HF_ID_RE.test(model)) return Response.json({ error: "`model` must be a Hugging Face repo id like owner/name" }, { status: 400 });
      anyHub = true;
      models.push({ model, servedName: m.servedName ?? model.split("/")[1] });
    } else {
      return Response.json({ error: 'Each model needs `source` "hf" or "finetune"' }, { status: 400 });
    }
  }
  const hfToken = anyHub ? (await getHfToken()) || undefined : undefined;

  const payload = { models, device: b.device, threads: b.threads, ...(hfToken ? { hfToken } : {}) };
  try {
    const { status, json } = await engineDeployerCall<TtsDeployStatus>("/engines/tts/deploy", payload, { timeoutMs: 30_000 });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json({ error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) }, { status: err.status });
    }
    return Response.json({ error: err instanceof Error ? err.message : "Text-to-speech engine deploy failed" }, { status: 500 });
  }
}

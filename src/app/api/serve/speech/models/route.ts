import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { AsrDeployStatus, TtsDeployStatus } from "@/lib/engine-deployer-types";
import { fetchTrainingJobs } from "@/lib/finetune";
import { joinSpeechModels, type SpeechModelsResponse } from "@/lib/speech-models";
import { locateTrainedSpeechModels } from "@/lib/trained-speech-models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The speech models the app knows about: speech fine-tune jobs joined with the models found on the Transformer Lab
 * volume (by job id), and the Hugging Face models `rantai-asr` and `rantai-tts` serve, with `served` marking what is live now.
 * `?details=1` adds each model's generation settings and file list (for checking how a fine-tune differs from its base).
 *
 * `error` is set when the volume could not be searched; the jobs are still listed (with `path: null`), so the caller
 * can tell "could not look" from "nothing saved".
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const details = new URL(req.url).searchParams.get("details") === "1";
  const asrStatus = engineDeployerConfigured()
    ? engineDeployerCall<AsrDeployStatus>("/engines/asr/status", undefined, { timeoutMs: 10_000 })
        .then((r) => r.json)
        .catch(() => null)
    : Promise.resolve(null);
  const ttsStatus = engineDeployerConfigured()
    ? engineDeployerCall<TtsDeployStatus>("/engines/tts/status", undefined, { timeoutMs: 10_000 })
        .then((r) => r.json)
        .catch(() => null)
    : Promise.resolve(null);
  const [jobs, located, status, tts] = await Promise.all([fetchTrainingJobs(), locateTrainedSpeechModels(), asrStatus, ttsStatus]);
  const body: SpeechModelsResponse = {
    models: joinSpeechModels(jobs, located.models, status, { details, tts }),
    ...(located.error ? { error: located.error } : {}),
  };
  return Response.json(body);
}

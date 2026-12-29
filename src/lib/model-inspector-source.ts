/** BFF resolves a current registry ID on every call. Browser paths are never used. */
import { fetchDownloaded, fetchServable } from "@/lib/models-catalog";
import { fetchTrainingJobs } from "@/lib/finetune";
import { locateTrainedSpeechModels } from "@/lib/trained-speech-models";
import { engineDeployerCall } from "@/lib/deployer-client";
import type { AsrDeployStatus, TtsDeployStatus } from "@/lib/engine-deployer-types";
import type { ArtifactSource } from "@/lib/model-inspector-service";
import { InspectionError } from "@/lib/model-inspector";

function tlSource(path: string | undefined): ArtifactSource {
  const prefix = "/root/.transformerlab/";
  if (!path?.startsWith(prefix)) throw new InspectionError("ARTIFACT_NOT_IN_INSPECTOR_VOLUMES", 422);
  return { kind: "tl", relative: path.slice(prefix.length) };
}
export async function resolveInspectionSource(id: string): Promise<ArtifactSource> {
  if (!id || id.length > 512 || /[\x00-\x1f\\]/.test(id) || id.split("/").some(p => p === "." || p === "..")) throw new InspectionError("INVALID_MODEL_ID", 400);
  if (id.startsWith("speech-ft-")) {
    const [jobs, located] = await Promise.all([fetchTrainingJobs(), locateTrainedSpeechModels()]);
    const jobId = id.slice("speech-ft-".length); const model = located.models.find(m => m.jobId === jobId);
    if (!model || !jobs.some(j => j.id === jobId && (j.kind === "asr" || j.kind === "tts"))) throw new InspectionError("MODEL_MISSING", 404);
    return tlSource(model.path);
  }
  if (id.startsWith("speech-hf-")) {
    const [asr, tts] = await Promise.all([
      engineDeployerCall<AsrDeployStatus>("/engines/asr/status").then(r => r.json),
      engineDeployerCall<TtsDeployStatus>("/engines/tts/status").then(r => r.json),
    ]);
    const models = [...(asr.phase === "ready" && asr.model ? [asr.model] : []), ...(tts.phase === "ready" ? (tts.models ?? []).map(m => m.model) : [])];
    const repo = models.find(m => `speech-hf-${m.replace(/[/:]/g, "--")}` === id);
    if (!repo) throw new InspectionError("MODEL_MISSING", 404); return { kind: "hf", repo };
  }
  if (id.startsWith("tl:")) {
    const model = (await fetchDownloaded()).find(m => m.id === id.slice(3));
    if (!model) throw new InspectionError("MODEL_MISSING", 404); return tlSource(model.localPath);
  }
  const model = (await fetchServable()).find(m => m.id === id);
  if (!model) throw new InspectionError("MODEL_MISSING", 404);
  return { kind: "ollama", tag: model.id };
}

import type { AsrDeployStatus, TtsDeployStatus } from "@/lib/engine-deployer-types";
import type { TrainingJob } from "@/lib/finetune";
import type { TrainedSpeechGeneration, TrainedSpeechModelInfo } from "@/lib/serve-trained-models";

/**
 * One speech model the app knows about: a fine-tune (a Transformer Lab job, with the model it saved if the scan found
 * one) or a Hugging Face model `rantai-asr` or `rantai-tts` is serving right now. Shared by the Deploy dialog and the Model Registry.
 */
export type SpeechModelRow = {
  source: "finetune" | "hf";
  /** The Transformer Lab job; null for a Hugging Face model. */
  jobId: string | null;
  name: string;
  status: string;
  base: string;
  kind: "asr" | "tts";
  /** The saved model's folder as the speech engine sees it, or null when no marker was found for the job. */
  path: string | null;
  language: string | null;
  werBefore: number | null;
  werAfter: number | null;
  dtype: string | null;
  weightsBytes: number | null;
  /** True when `rantai-asr` (kind asr) or `rantai-tts` (kind tts) is ready and serving exactly this model. */
  served: boolean;
  /** Only with `?details=1`. */
  generation?: TrainedSpeechGeneration;
  files?: string[];
};

export type SpeechModelsResponse = { models: SpeechModelRow[]; error?: string };

const HF_ID_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Join the fine-tune jobs with the models found on disk (by job id) and mark what the speech engine serves. Pure.
 * A job that finished without a saved model keeps `path: null` so the UI can say so. A model on disk whose job is
 * not listed is left out: it could not be deployed through the job anyway.
 */
export function joinSpeechModels(
  jobs: TrainingJob[],
  located: TrainedSpeechModelInfo[],
  asr: Pick<AsrDeployStatus, "phase" | "model" | "servedName"> | null,
  opts: { details?: boolean; tts?: Pick<TtsDeployStatus, "phase" | "models"> | null } = {}
): SpeechModelRow[] {
  const byJob = new Map(located.map((m) => [m.jobId, m]));
  const servedModel = asr?.phase === "ready" ? asr.model : null;
  const ttsServed = opts.tts?.phase === "ready" ? (opts.tts.models ?? []).map((m) => m.model) : [];
  const rows: SpeechModelRow[] = [];
  for (const j of jobs) {
    if (j.kind !== "asr" && j.kind !== "tts") continue;
    const m = byJob.get(j.id);
    rows.push({
      source: "finetune",
      jobId: j.id,
      name: j.name,
      status: j.status,
      base: m?.base || j.model || "",
      kind: m?.kind ?? j.kind,
      path: m?.path ?? null,
      language: m?.language ?? null,
      werBefore: m?.werBefore ?? null,
      werAfter: m?.werAfter ?? null,
      dtype: m?.dtype ?? null,
      weightsBytes: m ? m.weightsBytes : null,
      served: Boolean(m && (m.kind === "tts" ? ttsServed.includes(m.path) : servedModel && servedModel === m.path)),
      ...(opts.details && m ? { generation: m.generation, files: m.files } : {}),
    });
  }
  if (servedModel && HF_ID_RE.test(servedModel)) {
    rows.push({
      source: "hf",
      jobId: null,
      name: servedModel,
      status: "READY",
      base: servedModel,
      kind: "asr",
      path: null,
      language: null,
      werBefore: null,
      werAfter: null,
      dtype: null,
      weightsBytes: null,
      served: true,
    });
  }
  for (const model of ttsServed) {
    if (!HF_ID_RE.test(model)) continue;
    rows.push({
      source: "hf",
      jobId: null,
      name: model,
      status: "READY",
      base: model,
      kind: "tts",
      path: null,
      language: null,
      werBefore: null,
      werAfter: null,
      dtype: null,
      weightsBytes: null,
      served: true,
    });
  }
  return rows;
}

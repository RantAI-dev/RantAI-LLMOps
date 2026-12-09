/**
 * Server-side checks of a speech-recognition fine-tune request (POST /api/finetune/submit with method "asr").
 * Pure apart from one injectable `fetch`, so it is unit-tested without the network.
 *
 * The base must be a Whisper checkpoint: the trainer loads it with WhisperForConditionalGeneration and checks
 * `model_type == "whisper"` after loading, which is minutes into the job. `config.json` of the Hugging Face repo is
 * the source of truth (its architecture), read through `speechTask` like everywhere else.
 */
import { speechTask } from "@/lib/model-capabilities";

const HF_RESOLVE = "https://huggingface.co";
const FETCH_TIMEOUT_MS = 8000;

export const ASR_BASE_HINT = "openai/whisper-small";

/**
 * Why `baseModel` cannot be used for a speech-recognition fine-tune, or null when it can (or cannot be checked).
 * Only a config that was actually read and says it is not Whisper is a refusal: an unreachable Hub, a gated repo
 * or a local path return null, and the trainer fails loudly on those itself.
 */
export async function asrBaseProblem(baseModel: string, opts: { token?: string; fetchImpl?: typeof fetch } = {}): Promise<string | null> {
  const id = baseModel.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(id) || id.startsWith(".")) return null; // a local path / unknown shape: not checkable here
  const doFetch = opts.fetchImpl ?? fetch;
  let config: unknown;
  try {
    const res = await doFetch(`${HF_RESOLVE}/${id}/resolve/main/config.json`, {
      headers: opts.token ? { Authorization: `Bearer ${opts.token}` } : undefined,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    config = await res.json();
  } catch {
    return null;
  }
  if (typeof config !== "object" || config === null) return null;
  const c = config as { architectures?: unknown; model_type?: unknown };
  const architecture = Array.isArray(c.architectures) ? c.architectures.filter((a): a is string => typeof a === "string") : [];
  if (c.model_type === "whisper" || speechTask({ architecture }) === "asr") return null;
  return (
    `"${id}" is not a Whisper model (${architecture.length ? architecture.join(", ") : `model_type ${JSON.stringify(c.model_type ?? "unknown")}`}), ` +
    `so it cannot be fine-tuned for speech recognition. Pick a Whisper base such as ${ASR_BASE_HINT}.`
  );
}

type AsrBody = {
  epochs?: unknown;
  maxSteps?: unknown;
  batchSize?: unknown;
  gradientAccumulationSteps?: unknown;
  maxTrainRows?: unknown;
  maxEvalRows?: unknown;
  evalWerRows?: unknown;
  learningRate?: unknown;
  loraR?: unknown;
  language?: unknown;
};

/** Range problems of the ASR knobs (numbers are already coerced by the route). Empty = fine. */
export function asrParamProblems(b: AsrBody): string[] {
  const out: string[] = [];
  const int = (v: unknown, name: string, min: number, max?: number) => {
    if (v === undefined || v === null) return;
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || (max !== undefined && v > max)) {
      out.push(`${name} must be a whole number${max !== undefined ? ` from ${min} to ${max}` : ` of at least ${min}`}`);
    }
  };
  int(b.epochs, "epochs", 1, 50);
  if (b.maxSteps !== undefined && b.maxSteps !== null && b.maxSteps !== -1) int(b.maxSteps, "maxSteps", 1);
  int(b.batchSize, "batchSize", 1, 64);
  int(b.gradientAccumulationSteps, "gradientAccumulationSteps", 1, 64);
  int(b.maxTrainRows, "maxTrainRows", 0);
  int(b.maxEvalRows, "maxEvalRows", 0);
  int(b.evalWerRows, "evalWerRows", 1, 1000);
  int(b.loraR, "loraR", 1, 256);
  if (b.learningRate !== undefined && b.learningRate !== null && (typeof b.learningRate !== "number" || !(b.learningRate > 0) || b.learningRate > 0.01)) {
    out.push("learningRate must be a number above 0 and at most 0.01");
  }
  if (b.language !== undefined && b.language !== null && (typeof b.language !== "string" || !/^[a-z]{2,3}$/.test(b.language))) {
    out.push('language must be a code like "id" or "en"');
  }
  return out;
}

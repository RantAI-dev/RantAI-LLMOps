/**
 * Facts about the VITS (MMS-TTS) text-to-speech fine-tune that both the browser and the server need. Pure and
 * client-safe: no imports from server code, so the form, the submit route and `finetune.ts` all read the same
 * answers.
 *
 * The trainer is `trainers/vits-tts-train` (facebook/mms-tts-ind, one speaker, 16 kHz). The Orpheus/CSM trainer
 * from the Transformer Lab gallery stays available as the other TTS base.
 */

/** The default base: the Indonesian MMS-TTS checkpoint (VITS, 36M parameters, 16 kHz). */
export const TTS_VITS_DEFAULT_MODEL = "facebook/mms-tts-ind";
export const TTS_VITS_ARCHITECTURE = "VitsModel";
/** Bases offered in the form for the VITS trainer. */
export const TTS_VITS_BASE_OPTIONS: readonly string[] = [TTS_VITS_DEFAULT_MODEL];

/** Shown next to the base and in the docs: the MMS-TTS weights and the default training data are non-commercial. */
export const TTS_VITS_LICENCE_NOTE =
  "MMS-TTS models are CC-BY-NC 4.0 (non-commercial use only). The Indonesian demo dataset (INDspeech) is CC-BY-NC-SA 4.0: use it for demos and internal tests, do not re-share it.";

const MMS_TTS = /^facebook\/mms-tts-([a-z]{3})$/i;

/** Is this a base the VITS trainer can fine-tune? A MMS-TTS repo name, or an explicit `VitsModel` architecture. */
export function isVitsTtsBase(model: string | null | undefined, architecture?: string | null): boolean {
  if (architecture && /^VitsModel(?:ForPreTraining)?$/.test(architecture)) return true;
  return typeof model === "string" && MMS_TTS.test(model.trim());
}

/** The MMS language code of a base ("facebook/mms-tts-ind" gives "ind"); "ind" when the name does not say. */
export function vitsLanguageOf(model: string | null | undefined): string {
  const m = typeof model === "string" ? MMS_TTS.exec(model.trim()) : null;
  return m ? m[1].toLowerCase() : "ind";
}

type VitsBody = {
  epochs?: unknown;
  maxSteps?: unknown;
  batchSize?: unknown;
  gradientAccumulationSteps?: unknown;
  maxTrainRows?: unknown;
  learningRate?: unknown;
};

/** Range problems of the VITS knobs (numbers are already coerced by the route). Empty = fine. */
export function vitsParamProblems(b: VitsBody): string[] {
  const out: string[] = [];
  const int = (v: unknown, name: string, min: number, max?: number) => {
    if (v === undefined || v === null) return;
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || (max !== undefined && v > max)) {
      out.push(`${name} must be a whole number${max !== undefined ? ` from ${min} to ${max}` : ` of at least ${min}`}`);
    }
  };
  int(b.epochs, "epochs", 1, 2000);
  if (b.maxSteps !== undefined && b.maxSteps !== null && b.maxSteps !== -1) int(b.maxSteps, "maxSteps", 1);
  int(b.batchSize, "batchSize", 1, 64);
  int(b.gradientAccumulationSteps, "gradientAccumulationSteps", 1, 64);
  int(b.maxTrainRows, "maxTrainRows", 0);
  if (b.learningRate !== undefined && b.learningRate !== null && (typeof b.learningRate !== "number" || !(b.learningRate > 0) || b.learningRate > 0.001)) {
    out.push("learningRate must be a number above 0 and at most 0.001");
  }
  return out;
}

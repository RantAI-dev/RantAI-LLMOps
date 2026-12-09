/**
 * Whisper checkpoints offered for speech recognition. Pure data, so the fine-tune form, the Deploy screen and the
 * server all read one list without pulling server code into the browser bundle.
 * Small is the default: it trains in minutes and its base error on Indonesian is high enough for a fine-tune to
 * show. Turbo is the production-quality base.
 */
export const ASR_DEFAULT_MODEL = "openai/whisper-small";

export const ASR_MODELS = [
  { id: "openai/whisper-small", name: "Whisper small (244M, recommended)", sizeMb: 970 },
  { id: "openai/whisper-large-v3-turbo", name: "Whisper large-v3 turbo (809M)", sizeMb: 3200 },
] as const;

export const ASR_BASE_OPTIONS = ASR_MODELS.map((m) => m.id) as readonly string[];

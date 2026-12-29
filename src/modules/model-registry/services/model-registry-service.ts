import type { SpeechModelsResponse } from "@/lib/speech-models";
import { speechToRegistryModel, tlToRegistryModel } from "@/modules/model-registry/lib/from-tl";
import type { RegistryModel } from "@/modules/model-registry/types";

/**
 * The data seam for the Model Registry.
 *
 * Both `seedModels()` and `fetchModels()` reflect REAL state — no mock models.
 * The registry lists the models actually resident in Ollama (the `servable`
 * catalog list, which includes served fine-tunes), via our `/api/models/catalog`
 * BFF (server-side permanent key, works regardless of the app login). The
 * deployment / usage / evaluation analytics in the detail drawer have no backend
 * yet, so they stay as honest zeroed placeholders (not fabricated numbers).
 *
 * Speech models (fine-tuned Whisper and the one `rantai-asr` serves) are not in Ollama; they come from
 * `/api/serve/speech/models` and are listed as read-only "Speech Recognition" rows.
 */

/** Empty until the real list loads — we never seed fake models. */
export function seedModels(): RegistryModel[] {
  return [];
}

type CatalogResponse = {
  downloaded?: NonNullable<CatalogResponse["servable"]>;
  servable?: Array<{
    id: string;
    name: string;
    architecture: string;
    sizeMb: number | null;
    isGguf: boolean;
    downloaded: boolean;
    hfRepo?: string;
    localPath?: string;
  }>;
};

/** The speech models, or none when the route fails: a speech problem never empties the registry. */
async function fetchSpeechModels(): Promise<SpeechModelsResponse["models"]> {
  try {
    const res = await fetch("/api/serve/speech/models", { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json()) as Partial<SpeechModelsResponse> | null;
    return Array.isArray(data?.models) ? data.models : [];
  } catch {
    return [];
  }
}

/** Async load: the real Ollama-resident models via the catalog BFF, plus the speech models. */
export async function fetchModels(): Promise<RegistryModel[]> {
  const [res, speech] = await Promise.all([fetch("/api/models/catalog", { cache: "no-store" }), fetchSpeechModels()]);
  if (!res.ok) throw new Error(`catalog ${res.status}`);
  const data = (await res.json()) as CatalogResponse;
  const now = new Date().toISOString();
  const chat = (data.servable ?? []).map((m) => tlToRegistryModel(m, now));
  // A speech model is listed once: a fine-tune with no saved model on disk (path null) is not a model yet.
  const speechRows = speech.filter((m) => m.source === "hf" || m.path !== null).map((m) => speechToRegistryModel(m, now));
  const downloaded = (data.downloaded ?? []).map(m => ({
    ...tlToRegistryModel(m, now), id: `tl:${m.id}`, localPath: null,
    deploymentReadiness: "Need Review" as const,
    compatibilityStatus: "Need Review" as const,
  }));
  return [...chat, ...downloaded, ...speechRows];
}

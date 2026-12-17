import { ENGINES } from "@/lib/engine-catalog";
import type { EngineInfo } from "@/lib/inference-engines";

/** One model the Compare tab can send a prompt to: already serving, so no GPU memory is spent loading it. */
export type CompareCandidate = {
  /** `${engine}::${model}` */
  key: string;
  /** EngineId */
  engine: string;
  /** "vLLM" | "Ollama" | … */
  engineLabel: string;
  /** The served name sent as `model`. */
  model: string;
  /** Display name. */
  label: string;
};

export function candidateKey(engine: string, model: string): string {
  return `${engine}::${model}`;
}

const stripLatest = (name: string) => name.replace(/:latest$/, "");

/**
 * The models Compare may use. vLLM, SGLang and Peregrine only serve what is loaded, so every model they
 * list is a candidate. Ollama lists every pulled model and loads one on first use, so only the names
 * in memory (`/api/ps`) count, minus embedding-only models, which cannot chat.
 */
export function buildCompareCandidates(
  engines: EngineInfo[],
  ollamaLoaded: string[],
  ollamaEmbeddingOnly: string[] = [],
): CompareCandidate[] {
  const out: CompareCandidate[] = [];
  const embedding = new Set(ollamaEmbeddingOnly.map(stripLatest));
  for (const e of engines) {
    if (!e.configured || !e.available) continue;
    const mk = (model: string, label: string): CompareCandidate => ({
      key: candidateKey(e.id, model),
      engine: e.id,
      engineLabel: e.label,
      model,
      label,
    });
    if (ENGINES[e.id]?.models === "ollama-native") {
      const seen = new Set<string>();
      for (const name of ollamaLoaded) {
        const bare = stripLatest(name);
        if (seen.has(bare) || embedding.has(bare)) continue;
        seen.add(bare);
        out.push(mk(name, name));
      }
    } else {
      for (const m of e.models) out.push(mk(m.id, m.name || m.id));
    }
  }
  return out;
}

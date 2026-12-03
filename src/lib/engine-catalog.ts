/**
 * The inference engines LLMOps can talk to, described as data.
 *
 * Every engine is a separate server with an OpenAI-compatible `/v1`; LLMOps only
 * routes to it. What differs between engines — where its URL comes from, how it
 * lists models, how a client's model name maps to the wire, which metrics it
 * exposes, whether it hot-loads LoRA adapters — is written down here once, and
 * the registry (inference-engines.ts), metrics (engine-metrics.ts), LoRA
 * (engine-lora.ts), routes and UI look it up instead of branching on engine ids.
 * Adding an engine = one entry here + its launcher, plus a metrics mapping and a
 * LoRA driver if it has those capabilities.
 *
 * Pure data, no env and no server imports: safe in client components. The
 * server-side wiring (env values, live model lists) lives in inference-engines.ts.
 */

export const ENGINE_IDS = ["ollama", "vllm", "sglang", "peregrine"] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

/**
 * How a client's model pick becomes the `model` on the wire.
 *  - `passthrough`: the engine resolves names itself and refuses unknown ones (Ollama, vLLM).
 *  - `sglang-qualified`: an adapter is `<base>:<adapter>`, and any other name is answered by the
 *    base with HTTP 200 — so unknown names must be refused before the request goes out.
 *  - `served-only`: names go through unchanged, but a server with ONE model answers any name with
 *    it (Peregrine, like llama-server) — so a name not in `/v1/models` is refused here.
 */
export type ModelNaming = "passthrough" | "sglang-qualified" | "served-only";

export type EngineCapabilities = {
  /** Hot-loads LoRA adapters at runtime (attach/detach on the Deployments page). */
  lora: boolean;
  /** Reports per-model input capabilities (Ollama `/api/tags`, Peregrine `architecture.input_modalities`),
   *  so a text-only model is KNOWN to refuse images. */
  reportsVision: boolean;
  /** Serves GGUF files. */
  gguf: boolean;
  /** Exposes Prometheus `/metrics` with a mapping in engine-metrics.ts. */
  metrics: boolean;
};

export type EngineDescriptor = {
  id: EngineId;
  label: string;
  /** One line on what the engine is for, in the user's terms (Deployments card tooltip). */
  blurb: string;
  /** Env var with the engine's base URL (`…/v1`). */
  urlVar: string;
  /** Env var with its bearer key, for an engine that may be launched with one. */
  keyVar: string | null;
  /** Example value of `urlVar`, for "not configured" hints. */
  exampleUrl: string;
  /** Only configured when `urlVar` is set. The one engine that is not opt-in is the default. */
  optIn: boolean;
  /** How its model list is read: Ollama's native `/api/tags`, or `/v1/models`. */
  models: "ollama-native" | "openai";
  naming: ModelNaming;
  capabilities: EngineCapabilities;
  /** How to attach adapters at launch (env var or flag), for engines with `lora`. */
  launchAdapters?: string;
  /** Added to a 404 from `/metrics`, when the engine needs a flag to expose them. */
  metricsNotFoundHint?: string;
  /** Extra fields merged into every chat request body sent to this engine. */
  chatExtras?: Record<string, unknown>;
};

const CATALOG = {
  ollama: {
    id: "ollama",
    label: "Ollama",
    blurb: "Fast & simple. Serves every downloaded GGUF model at once.",
    urlVar: "OLLAMA_BASE_URL",
    keyVar: null,
    exampleUrl: "http://ollama:11434",
    optIn: false,
    models: "ollama-native",
    naming: "passthrough",
    capabilities: { lora: false, reportsVision: true, gguf: true, metrics: false },
  },
  vllm: {
    id: "vllm",
    label: "vLLM",
    blurb:
      "Full precision (safetensors) & high concurrency. Serves a base model, plus LoRA adapters routed to per request.",
    urlVar: "VLLM_BASE_URL",
    keyVar: "VLLM_API_KEY",
    exampleUrl: "http://host:8001/v1",
    optIn: true,
    models: "openai",
    naming: "passthrough",
    capabilities: { lora: true, reportsVision: false, gguf: false, metrics: true },
    launchAdapters: "VLLM_LORA_MODULES",
    // The vLLM base (Llama-SEA-LION-v3.5-8B-R) is a reasoning model whose chat
    // template emits <think>…</think> traces. Turn them off so the chat shows
    // only the answer. The template's flag is `thinking` (NOT the Qwen-style
    // `enable_thinking`); an unused kwarg is ignored by templates that don't read
    // it, so this is safe for the adapters and any other model.
    chatExtras: { chat_template_kwargs: { thinking: false } },
  },
  sglang: {
    id: "sglang",
    label: "SGLang",
    blurb:
      "Like vLLM (safetensors, a base model plus LoRA adapters per request), and faster with many users at once. Adapters can be loaded without a restart.",
    urlVar: "SGLANG_BASE_URL",
    keyVar: "SGLANG_API_KEY",
    exampleUrl: "http://host:30000/v1",
    optIn: true,
    models: "openai",
    naming: "sglang-qualified",
    capabilities: { lora: true, reportsVision: false, gguf: false, metrics: true },
    launchAdapters: "--lora-paths",
    metricsNotFoundHint: "start SGLang with --enable-metrics",
  },
  peregrine: {
    id: "peregrine",
    label: "Peregrine",
    blurb:
      "Runs GGUF models on the CPU (pure Rust), next to the GPU engines and without GPU memory. No LoRA at runtime: merge a fine-tune and export it to GGUF first.",
    urlVar: "PEREGRINE_BASE_URL",
    // `peregrine serve` has no auth: keep it on the internal network, reach it from outside through the gateway.
    keyVar: null,
    exampleUrl: "http://peregrine:8201/v1",
    optIn: true,
    models: "openai",
    naming: "served-only",
    capabilities: { lora: false, reportsVision: true, gguf: true, metrics: true },
    // Qwen3-style GGUFs think by default and stream it as `reasoning_content`, which the chat does
    // not show: the reply looked empty until the thinking ended (or ran out of tokens). Peregrine
    // reads llama-server's switch for it.
    chatExtras: { chat_template_kwargs: { enable_thinking: false } },
  },
} as const satisfies Record<EngineId, EngineDescriptor>;

/** Every engine's descriptor, by id. Order of ENGINE_IDS = display order (default first). */
export const ENGINES: Record<EngineId, EngineDescriptor> = CATALOG;

/** The engine used when the client names none. */
export const DEFAULT_ENGINE: EngineId = "ollama";

type WithCapability<C extends keyof EngineCapabilities> = {
  [K in EngineId]: (typeof CATALOG)[K]["capabilities"][C] extends true ? K : never;
}[EngineId];

/** Engines that hot-load LoRA adapters. */
export type LoraEngineId = WithCapability<"lora">;
/** Engines with a Prometheus `/metrics` mapping. */
export type MetricsEngineId = WithCapability<"metrics">;

export const LORA_ENGINES = ENGINE_IDS.filter((id): id is LoraEngineId => ENGINES[id].capabilities.lora);
export const METRICS_ENGINES = ENGINE_IDS.filter((id): id is MetricsEngineId => ENGINES[id].capabilities.metrics);

export function isEngineId(v: unknown): v is EngineId {
  return typeof v === "string" && (ENGINE_IDS as readonly string[]).includes(v);
}

export function isLoraEngine(v: unknown): v is LoraEngineId {
  return isEngineId(v) && ENGINES[v].capabilities.lora;
}

/** `"vllm" or "sglang"` — for "engine must be …" errors. */
export function quotedIds(ids: readonly string[]): string {
  const q = ids.map((id) => `"${id}"`);
  return q.length > 1 ? `${q.slice(0, -1).join(", ")} or ${q[q.length - 1]}` : (q[0] ?? "");
}

/**
 * Server-only registry of inference engines.
 *
 * v0.40.0 delegates serving to an external OpenAI-compatible engine. Until now
 * that was hardwired to Ollama in every route. This module makes the engine a
 * choice: Ollama (GGUF, serves every pulled model, run on the host) and vLLM
 * (safetensors, full precision). vLLM serves one base model, and — when launched
 * with `--enable-lora` / VLLM_LORA_MODULES — additional LoRA adapters the client
 * picks per request via the `model` field (base / ask / learn / practice). Both
 * engines speak `/v1`, so once a route resolves the engine's base URL + headers
 * the rest of the proxy is identical, and each served name (base or adapter) is
 * just another entry in `/v1/models`.
 *
 * vLLM is optional: it is only "configured" when VLLM_BASE_URL is set. Fase 0
 * proved it runs on the GB10; a permanent instance (and that env var) lands in
 * the deployment work. Until then it shows as configured=false, not an error.
 *
 * SGLang (SGLANG_BASE_URL) is a third, opt-in engine shaped like vLLM: one base
 * plus LoRA adapters. Its one difference matters: it selects an adapter with
 * `model: "<base>:<adapter>"`, and it answers ANY other name — a bare adapter
 * name, a typo, an unloaded adapter — with the base model and HTTP 200. So
 * requests to it go through `sglangRequestModel`, which maps the names clients
 * already use (base / ask / …) and refuses the rest.
 *
 * What differs per engine (env vars, model listing, naming, capabilities) is
 * data in engine-catalog.ts; this module only wires it to env and live calls.
 */
import { DEFAULT_ENGINE, ENGINE_IDS, ENGINES, isEngineId, type EngineId } from "@/lib/engine-catalog";
import { INFERENCE_MODEL } from "@/lib/inference";
import { visionFromModelName, visionFromOllama } from "@/lib/model-capabilities";
import { OLLAMA_V1, listLoadedOllamaModels, listOllamaModels, loadedOllamaModel, ollamaModelNumCtx, ollamaUp } from "@/lib/ollama";

export type { EngineId };
export { DEFAULT_ENGINE };

/** A model an engine is currently serving. `root` is what vLLM's /v1/models
 *  exposes behind a served-name alias: for the base it's the real model
 *  (e.g. aisingapore/Gemma-SEA-LION-v4-4B-VL), for a LoRA adapter its on-disk dir.
 *  `parent` is set by SGLang on LoRA adapters: the served name of their base. */
export type ServedModel = {
  id: string;
  name: string;
  isGguf: boolean;
  root?: string;
  parent?: string;
  /** Takes images. `true` = known to; `false` = known text-only (Ollama reports capabilities);
   *  absent = unknown (vLLM / SGLang do not say, and a name that does not look like a VL model proves nothing). */
  vision?: boolean;
  /** Max context in tokens when the engine reports it (vLLM / SGLang `max_model_len`, llama.cpp-style
   *  `meta.n_ctx`, Ollama `/api/ps` `context_length` for models in memory). Absent = unknown. */
  contextLength?: number;
};

const positiveInt = (n: unknown): number | undefined =>
  typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;

/**
 * Mark vLLM / SGLang models whose HF repo id looks like a VL model. Both engines serve one base plus
 * LoRA adapters trained on it, so the adapters take images exactly when the base does.
 */
export function withNameVision(models: ServedModel[], baseRepo?: string | null): ServedModel[] {
  const base = models.find((m) => !m.parent) ?? models[0];
  if (!base) return models;
  const vl = [baseRepo, base.root, base.id].some((n) => !!n && visionFromModelName(n));
  return vl ? models.map((m) => ({ ...m, vision: true })) : models;
}

/** What an engine can report about itself for the Serve UI. */
export type EngineInfo = {
  id: EngineId;
  label: string;
  /** OpenAI-compatible base, e.g. http://host:8001/v1. "" when not configured. */
  v1BaseUrl: string;
  /** Has a base URL at all (vLLM is opt-in via env). */
  configured: boolean;
  /** Reachable right now. */
  available: boolean;
  /** The hot / served model, if the engine reports one. */
  loaded: string | null;
  /** The REAL base model behind the served-name alias (vLLM `root` of models[0]),
   *  e.g. aisingapore/Gemma-SEA-LION-v4-4B-VL — so the UI can show which model is
   *  actually loaded, not just the alias. Null when unknown/not applicable. */
  baseModel: string | null;
  /** Models this engine can serve. */
  models: ServedModel[];
};

/**
 * Each opt-in engine's base URL and key, read once at startup from the env vars
 * its descriptor names. An unset URL leaves the engine listed but not configured;
 * the key is only set when the engine was launched with `--api-key`. Ollama (the
 * one engine that is not opt-in) always has a URL, with its own default.
 */
const ENV_URL = Object.fromEntries(
  ENGINE_IDS.map((id) => [id, (process.env[ENGINES[id].urlVar] ?? "").replace(/\/$/, "")])
) as Record<EngineId, string>;
const ENV_KEY = Object.fromEntries(
  ENGINE_IDS.map((id) => [id, ENGINES[id].keyVar ? (process.env[ENGINES[id].keyVar!] ?? "") : ""])
) as Record<EngineId, string>;

/** The engine's `/v1` base ("" for an opt-in engine whose URL is not set). */
function engineV1Url(id: EngineId): string {
  return ENGINES[id].optIn ? ENV_URL[id] : OLLAMA_V1;
}

/** Auth headers for an engine's `/v1` (empty for a keyless engine). */
export function engineHeaders(id: EngineId): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (ENV_KEY[id]) headers.Authorization = `Bearer ${ENV_KEY[id]}`;
  return headers;
}

/**
 * List models from any OpenAI-compatible `/v1/models`. Used for vLLM (and as a
 * generic fallback); Ollama is read through its richer native `/api/tags`.
 */
export async function listOpenAIModels(
  v1BaseUrl: string,
  headers: Record<string, string> = {}
): Promise<ServedModel[]> {
  if (!v1BaseUrl) return [];
  try {
    const res = await fetch(`${v1BaseUrl}/models`, { headers, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        root?: string;
        parent?: string | null;
        architecture?: { input_modalities?: unknown };
        max_model_len?: unknown;
        meta?: { n_ctx?: unknown; n_ctx_train?: unknown };
      }>;
    };
    return (data.data ?? [])
      .filter((m) => m.id)
      .map((m) => {
        // Peregrine (and other llama.cpp-style servers) say what a model takes; vLLM / SGLang do not.
        const inputs = m.architecture?.input_modalities;
        const contextLength = positiveInt(m.max_model_len) ?? positiveInt(m.meta?.n_ctx) ?? positiveInt(m.meta?.n_ctx_train);
        return {
          id: m.id as string,
          name: m.id as string,
          isGguf: false,
          root: m.root,
          ...(m.parent ? { parent: m.parent } : {}),
          ...(Array.isArray(inputs) ? { vision: inputs.includes("image") } : {}),
          ...(contextLength ? { contextLength } : {}),
        };
      });
  } catch {
    return [];
  }
}

async function ollamaInfo(): Promise<EngineInfo> {
  const [available, models, inMemory] = await Promise.all([
    ollamaUp(),
    listOllamaModels(),
    listLoadedOllamaModels(),
  ]);
  const loaded = inMemory[0]?.name ?? null;
  const bare = (n: string) => n.replace(/:latest$/, "");
  const inMemoryCtx = (id: string) => inMemory.find((l) => bare(l.name) === bare(id))?.contextLength ?? null;
  // The context length a document attachment may fill (chat-area `fitDocuments`), which must be what Ollama really
  // serves, because it silently cuts the prompt beyond its `num_ctx`. In order:
  //  1. `/api/ps` `context_length`: the window the model in memory was loaded with. The truth, whatever set it.
  //  2. the Modelfile's `PARAMETER num_ctx` (`/api/show`): what Ollama will load it with, ahead of the server default.
  //  3. nothing: the client then assumes a conservative 4096 (ASSUMED_CONTEXT_TOKENS).
  // Not used: `/api/show` `model_info.*.context_length`, the TRAINED maximum. Our chat uses the OpenAI-compatible
  // `/v1`, which cannot send `options.num_ctx`, so Ollama would still serve its default and cut the prompt.
  const embeddingOnly = (caps: string[]) => caps.includes("embedding") && !caps.includes("completion");
  const ctxById = new Map<string, number | null>(
    await Promise.all(
      models.map(async (m): Promise<[string, number | null]> => [m.id, inMemoryCtx(m.id) ?? (available && !embeddingOnly(m.capabilities) ? await ollamaModelNumCtx(m.id) : null)]),
    ),
  );
  const ctxOf = (id: string) => ctxById.get(id) ?? null;
  return {
    id: "ollama",
    label: ENGINES.ollama.label,
    v1BaseUrl: OLLAMA_V1,
    configured: true, // Ollama is the always-present default engine.
    available,
    loaded,
    baseModel: loaded, // Ollama's served id is already the real model name.
    models: models.map((m) => ({
      id: m.id,
      name: m.name,
      isGguf: true,
      // Older Ollama builds report no capabilities at all: unknown, not "text only".
      ...(m.capabilities.length ? { vision: visionFromOllama(m.capabilities) } : {}),
      // From memory or the Modelfile (see above); none when Ollama says nothing.
      ...(ctxOf(m.id) ? { contextLength: ctxOf(m.id) as number } : {}),
    })),
  };
}

/**
 * The REAL model behind an engine's served-name alias, when `/v1/models` does not
 * give it. vLLM reports it as the base's `root`. SGLang reports the served name
 * there, so it is read from SGLang's native `/model_info`.
 */
const REAL_BASE_MODEL: Partial<Record<EngineId, (v1BaseUrl: string, headers: Record<string, string>) => Promise<string | null>>> = {
  sglang: async (v1BaseUrl, headers) => {
    try {
      const res = await fetch(`${v1BaseUrl.replace(/\/v1$/, "")}/model_info`, {
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) return ((await res.json()) as { model_path?: string }).model_path ?? null;
    } catch {
      /* the alias is still shown */
    }
    return null;
  },
};

/**
 * An engine read through `/v1/models`: one base, plus any LoRA adapters it
 * serves. Reachability == at least the base being listed.
 */
async function openAIEngineInfo(id: EngineId): Promise<EngineInfo> {
  const v1BaseUrl = engineV1Url(id);
  const off = { id, label: ENGINES[id].label, v1BaseUrl, loaded: null, baseModel: null, models: [] };
  if (!v1BaseUrl) return { ...off, configured: false, available: false };
  const headers = engineHeaders(id);
  const listed = await listOpenAIModels(v1BaseUrl, headers);
  const base = listed.find((m) => !m.parent) ?? listed[0];
  const realBase = REAL_BASE_MODEL[id];
  const baseModel = base ? (realBase ? await realBase(v1BaseUrl, headers) : (base.root ?? null)) : null;
  // An engine that reports what each model takes is trusted over a guess from the model's name.
  const { gguf, reportsVision } = ENGINES[id].capabilities;
  const typed = gguf ? listed.map((m) => ({ ...m, isGguf: true })) : listed;
  const models = reportsVision ? typed : withNameVision(typed, realBase ? baseModel : undefined);
  const first = models.find((m) => !m.parent) ?? models[0];
  return {
    ...off,
    configured: true,
    available: models.length > 0,
    loaded: base?.id ?? null,
    baseModel,
    // Base first, so the Serve and Playground lists read the same for every engine.
    models: first ? [first, ...models.filter((m) => m !== first)] : [],
  };
}

/** Live info for one engine, by how its descriptor says its models are read. */
function engineInfo(id: EngineId): Promise<EngineInfo> {
  return ENGINES[id].models === "ollama-native" ? ollamaInfo() : openAIEngineInfo(id);
}

/**
 * True only when the engine KNOWS the model cannot take images: Ollama lists capabilities, and a
 * model that lists some but not `vision` is text-only; Peregrine lists each model's input
 * modalities. Unknown (vLLM, SGLang, an unlisted model, an old Ollama without capabilities) is
 * false, so those requests are let through.
 */
export async function modelKnownTextOnly(engine: ResolvedEngine, model: string): Promise<boolean> {
  if (!ENGINES[engine.id].capabilities.reportsVision) return false;
  if (ENGINES[engine.id].models === "openai") {
    const m = (await listOpenAIModels(engine.v1BaseUrl, engine.headers)).find((x) => x.id === model);
    return m?.vision === false;
  }
  const bare = (s: string) => s.replace(/:latest$/, "");
  const m = (await listOllamaModels()).find((x) => bare(x.id) === bare(model));
  return !!m && m.capabilities.length > 0 && !visionFromOllama(m.capabilities);
}

/**
 * The name to send to SGLang for a client's model pick, or null when SGLang does
 * not serve it. The base keeps its served name; an adapter becomes
 * `<base>:<adapter>`; an already-qualified `<base>:<adapter>` passes through when
 * that adapter is loaded. Anything else is null, because SGLang itself would
 * quietly answer it with the base model.
 */
export function sglangRequestModel(model: string, served: ServedModel[]): string | null {
  const base = served.find((m) => !m.parent);
  if (!base) return null;
  if (model === base.id) return base.id;
  const adapter = model.startsWith(`${base.id}:`) ? model.slice(base.id.length + 1) : model;
  return served.some((m) => m.parent === base.id && m.id === adapter) ? `${base.id}:${adapter}` : null;
}

/** Every engine, with live availability. Order = display order (default first). */
export async function listEngines(): Promise<EngineInfo[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/stores")).demoEngines();
  return Promise.all(ENGINE_IDS.map(engineInfo));
}

export type ResolvedEngine = {
  id: EngineId;
  label: string;
  v1BaseUrl: string;
  configured: boolean;
  headers: Record<string, string>;
};

/**
 * Resolve a client-supplied engine id to what the chat proxy needs. Unknown or
 * missing → the default. `configured` is false when the engine has no base URL
 * (vLLM before deployment) — the caller should surface that instead of a
 * confusing connection error.
 */
export function resolveEngine(id?: string): ResolvedEngine {
  const engineId: EngineId = isEngineId(id) ? id : DEFAULT_ENGINE;
  const v1BaseUrl = engineV1Url(engineId);
  return {
    id: engineId,
    label: ENGINES[engineId].label,
    v1BaseUrl,
    configured: ENGINES[engineId].optIn ? Boolean(v1BaseUrl) : true,
    headers: engineHeaders(engineId),
  };
}

/** The env var that points the app at an engine, for "not configured" messages. */
export function engineUrlVar(id: EngineId): string {
  return ENGINES[id].urlVar;
}

/**
 * The model to send to an engine for a chat request.
 *
 * Ollama serves every pulled model, so the client's pick wins, falling back to
 * whatever is hot in VRAM. vLLM serves a single model fixed at launch, so an
 * absent pick resolves to that one served model. INFERENCE_MODEL is the last
 * resort for either.
 */
export async function resolveChatModel(engine: ResolvedEngine, bodyModel?: string): Promise<string> {
  if (bodyModel) return bodyModel;
  if (ENGINES[engine.id].models === "ollama-native") {
    const loaded = await loadedOllamaModel();
    if (loaded) return loaded;
    // INFERENCE_MODEL is a deployment-time guess and can name a model that was
    // never pulled — that used to surface as a bare 404 the moment anyone opened
    // Interact without picking a model. Only trust it when Ollama really has it;
    // otherwise fall back to whatever IS installed.
    // Only models that can hold a conversation are candidates. Ollama serves
    // embedding models (bge-m3, all-minilm) from the same list, and picking one
    // answers "does not support chat" — the same dead end as naming a model that
    // was never pulled. Treat an empty capability list as chat-capable, since
    // older Ollama builds do not report it at all.
    const canChat = (m: { capabilities: string[] }) =>
      m.capabilities.length === 0 || m.capabilities.some((c) => c !== "embedding");
    const installed = (await listOllamaModels()).filter(canChat);
    if (INFERENCE_MODEL && installed.some((m) => m.id === INFERENCE_MODEL)) return INFERENCE_MODEL;
    return installed[0]?.id || INFERENCE_MODEL || "default";
  }
  const served = await listOpenAIModels(engine.v1BaseUrl, engine.headers);
  return (served.find((m) => !m.parent) ?? served[0])?.id || INFERENCE_MODEL || "default";
}

/**
 * The model name to put on the wire for a resolved chat model, by the engine's
 * `naming` (see engine-catalog.ts). `error` is set when the engine does not serve
 * the name and would otherwise answer it silently with another model, so the
 * caller can refuse instead.
 */
export async function engineRequestModel(
  engine: ResolvedEngine,
  model: string
): Promise<{ model: string; error?: string }> {
  const naming = ENGINES[engine.id].naming;
  if (naming === "passthrough") return { model };
  const served = await listOpenAIModels(engine.v1BaseUrl, engine.headers);
  const mapped = naming === "served-only" ? (served.some((m) => m.id === model) ? model : null) : sglangRequestModel(model, served);
  if (mapped) return { model: mapped };
  const names = served.map((m) => m.id).join(", ") || "none";
  return { model, error: `${engine.label} does not serve "${model}" (serving: ${names}).` };
}

/** Extra fields the engine wants in every chat request body (see `chatExtras` in engine-catalog.ts). */
export function engineChatExtras(id: EngineId): Record<string, unknown> {
  return ENGINES[id].chatExtras ?? {};
}

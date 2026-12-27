/**
 * Server-only client for the local Ollama engine (serving + chat).
 *
 * Why this exists: Transformer Lab v0.40.0 removed built-in inference from the
 * backend entirely (no `/v1`, no `worker_start`). Serving is delegated to an
 * external engine. We run Ollama on the host and talk to its OpenAI-compatible
 * `/v1` for chat, and its native `/api/*` for model management. This is
 * deliberately decoupled from the TL orchestrator base (`INFERENCE_BASE_URL` /
 * `TL_ROOT`): TL handles train/eval/data/jobs, Ollama handles inference.
 */

/** Ollama root, e.g. http://localhost:11434 (WSL localhost forwards to Windows). */
export const OLLAMA_BASE_URL = (
  process.env.OLLAMA_BASE_URL ?? "http://localhost:11434"
).replace(/\/$/, "");

/** OpenAI-compatible base the chat BFF talks to. */
export const OLLAMA_V1 = `${OLLAMA_BASE_URL}/v1`;

export type OllamaModel = {
  id: string; // ollama tag, e.g. "qwen2.5:0.5b"
  name: string;
  sizeMb: number | null;
  /**
   * What the model can actually do, as Ollama reports it — e.g. ["completion"]
   * or ["embedding"]. An embedding model answers `/api/tags` like any other but
   * rejects a chat request, so anything picking a model automatically has to
   * look here first.
   */
  capabilities: string[];
};

/** Whether the Ollama server is reachable. */
export async function ollamaUp(): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/version`, {
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Models pulled into Ollama (available to chat with), via `/api/tags`. */
export async function listOllamaModels(): Promise<OllamaModel[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/stores")).demoOllamaModels();
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; size?: number; capabilities?: string[] }>;
    };
    return (data.models ?? [])
      .filter((m) => m.name)
      .map((m) => ({
        id: m.name as string,
        name: m.name as string,
        capabilities: m.capabilities ?? [],
        sizeMb: typeof m.size === "number" ? Math.round(m.size / (1024 * 1024)) : null,
      }));
  } catch {
    return [];
  }
}

export type LoadedOllamaModel = {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt: string | null;
  /** Context window in tokens the model was loaded with (`context_length`); null when Ollama does not say. */
  contextLength: number | null;
};

/**
 * All models currently resident in RAM/VRAM (`/api/ps`).
 */
export async function listLoadedOllamaModels(): Promise<LoadedOllamaModel[]> {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/ps`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; size?: number; size_vram?: number; expires_at?: string; context_length?: number }>;
    };
    return (data.models ?? [])
      .filter((m) => typeof m.name === "string" && m.name.length > 0)
      .map((m) => ({
        name: m.name as string,
        sizeBytes: typeof m.size === "number" && m.size > 0 ? m.size : 0,
        sizeVramBytes: typeof m.size_vram === "number" && m.size_vram > 0 ? m.size_vram : 0,
        expiresAt: typeof m.expires_at === "string" ? m.expires_at : null,
        contextLength:
          typeof m.context_length === "number" && Number.isInteger(m.context_length) && m.context_length > 0 ? m.context_length : null,
      }));
  } catch {
    return [];
  }
}

/** How long a `/api/show` answer is kept. The Modelfile of a pulled model only changes when it is re-created. */
const SHOW_TTL_MS = 10 * 60_000;
/** A failed lookup is kept briefly, so a down or slow Ollama is not asked again for every model on every poll. */
const SHOW_FAIL_TTL_MS = 30_000;
const numCtxCache = new Map<string, { value: number | null; at: number; ttl: number }>();

/** `num_ctx` from the `parameters` text of `/api/show` (lines like `num_ctx    8192`); null when the Modelfile sets none. */
export function parseNumCtx(parameters: unknown): number | null {
  if (typeof parameters !== "string") return null;
  const m = /^\s*num_ctx\s+(\d+)\s*$/m.exec(parameters);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The context window an Ollama model is configured to be served with by ITS OWN Modelfile (`PARAMETER num_ctx`,
 * from `/api/show`), or null when it sets none or Ollama cannot be asked.
 *
 * Deliberately NOT `model_info["<arch>.context_length"]`: that is the largest window the model was TRAINED for
 * (131072 for many models), not what Ollama serves. Ollama serves with `num_ctx` (the request's `options.num_ctx`,
 * else the Modelfile's, else the server default `OLLAMA_CONTEXT_LENGTH`) and silently cuts the prompt beyond it.
 * Our chat goes through the OpenAI-compatible `/v1`, which cannot set `num_ctx` per request, so the trained maximum
 * would promise a window the server does not give. Cached per model, with a timeout; any failure gives null.
 */
export async function ollamaModelNumCtx(model: string): Promise<number | null> {
  const hit = numCtxCache.get(model);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  let value: number | null = null;
  let ttl = SHOW_TTL_MS;
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (res.ok) value = parseNumCtx(((await res.json()) as { parameters?: unknown }).parameters);
    else ttl = SHOW_FAIL_TTL_MS;
  } catch {
    ttl = SHOW_FAIL_TTL_MS;
  }
  numCtxCache.set(model, { value, at: Date.now(), ttl });
  return value;
}

/** Forget the cached `/api/show` answers (tests, and after a model is re-created). */
export function clearOllamaShowCache(): void {
  numCtxCache.clear();
}

/**
 * Load (warm) an installed model into RAM/VRAM via `/api/generate` with an empty prompt.
 * Embedding models use `/api/embed` instead of `/api/generate`.
 */
export async function loadOllamaModel(model: string, opts: { isEmbedding?: boolean; keepAlive?: string } = {}): Promise<void> {
  const endpoint = opts.isEmbedding ? "/api/embed" : "/api/generate";
  const body = opts.isEmbedding
    ? { model, input: "", keep_alive: opts.keepAlive ?? "10m" }
    : { model, prompt: "", keep_alive: opts.keepAlive ?? "10m", stream: false };
  const res = await fetch(`${OLLAMA_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || `Ollama load failed (${res.status})`);
  }
}

/**
 * Immediately evict a loaded model from RAM/VRAM (`keep_alive: 0`) without stopping Ollama.
 */
export async function unloadOllamaModel(model: string, opts: { isEmbedding?: boolean } = {}): Promise<void> {
  const endpoint = opts.isEmbedding ? "/api/embed" : "/api/generate";
  const body = opts.isEmbedding
    ? { model, input: "", keep_alive: 0 }
    : { model, prompt: "", keep_alive: 0, stream: false };
  const res = await fetch(`${OLLAMA_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || `Ollama unload failed (${res.status})`);
  }
}

/**
 * The model currently resident in VRAM (`/api/ps`), if any. Ollama lazily loads
 * a model on first request and keeps it for `keep_alive`; this reports what's
 * hot. Falls back to null when nothing is loaded.
 */
export async function loadedOllamaModel(): Promise<string | null> {
  const loaded = await listLoadedOllamaModels();
  return loaded[0]?.name ?? null;
}

/**
 * Pull a model tag into Ollama (downloads if missing). Blocks until done. Streams
 * NDJSON progress; we drain it and surface a terminal error if one is reported.
 */
export async function pullOllamaModel(tag: string): Promise<void> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: tag, stream: false }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || `Ollama pull failed (${res.status})`);
  }
  const data = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
  if (data.error) throw new Error(data.error);
}

export type PullProgress = { status: string; percent: number | null };

/**
 * Pull a model and YIELD progress as it goes. `ref` is anything Ollama can pull:
 * an Ollama library tag (`qwen2.5:1.5b`) OR a Hugging Face GGUF repo
 * (`hf.co/{owner}/{repo}:{quant}`). Streams Ollama's NDJSON progress
 * (`{status,total,completed}` per layer); throws on a terminal error.
 */
export async function* pullOllamaModelProgress(ref: string): AsyncGenerator<PullProgress> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: ref, stream: true }),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || `Ollama pull failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let evt: { status?: string; total?: number; completed?: number; error?: string };
      try {
        evt = JSON.parse(line);
      } catch {
        continue;
      }
      if (evt.error) throw new Error(evt.error);
      const percent =
        typeof evt.total === "number" && evt.total > 0 && typeof evt.completed === "number"
          ? Math.round((evt.completed / evt.total) * 100)
          : null;
      yield { status: evt.status ?? "", percent };
    }
  }
}

/** Delete a model from Ollama (`DELETE /api/delete`). Returns whether it worked. */
export async function deleteOllamaModel(tag: string): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: tag }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ask Ollama to unload the resident model (free VRAM) by issuing a generate with
 * `keep_alive: 0`. Best-effort; returns whether Ollama accepted it.
 */
export async function unloadOllama(model?: string): Promise<boolean> {
  try {
    const target = model ?? (await loadedOllamaModel());
    if (!target) return true; // nothing loaded
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: target, keep_alive: 0 }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

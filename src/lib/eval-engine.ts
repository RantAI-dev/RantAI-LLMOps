/**
 * The engine a text eval (grounding, classification) asks: Ollama by default, or any configured engine
 * (vLLM, SGLang, Peregrine). Requests go through the same `/v1/chat/completions` the chat and the gateway
 * use, with the engine's auth, model-name mapping and chat extras, so the eval scores the model people call.
 */
import { DEFAULT_ENGINE, isEngineId } from "@/lib/engine-catalog";
import {
  engineChatExtras,
  engineRequestModel,
  engineUrlVar,
  resolveEngine,
  type ResolvedEngine,
} from "@/lib/inference-engines";
import { replyText } from "@/lib/vlm-eval-runner";

export type EvalTarget = { engine: ResolvedEngine; wireModel: string };

/** Resolve `{ engine, model }` from a request, or say why the eval cannot run (unknown / unconfigured engine, unserved name). */
export async function resolveEvalTarget(
  engineRaw: unknown,
  model: string
): Promise<EvalTarget | { error: string; status: number }> {
  if (engineRaw !== undefined && engineRaw !== null && engineRaw !== "" && !isEngineId(engineRaw)) {
    return { error: `Unknown engine ${JSON.stringify(engineRaw)}`, status: 400 };
  }
  const engine = resolveEngine(isEngineId(engineRaw) ? engineRaw : DEFAULT_ENGINE);
  if (!engine.configured) {
    return { error: `${engine.label} is not configured on this server (set ${engineUrlVar(engine.id)})`, status: 404 };
  }
  try {
    const wire = await engineRequestModel(engine, model);
    if (wire.error) return { error: wire.error, status: 404 };
    return { engine, wireModel: wire.model };
  } catch {
    return { error: `${engine.label} is not reachable right now`, status: 502 };
  }
}

/** One temperature-0 chat request; returns the answer text (a leading <think> block removed). */
export async function askEngine(
  t: EvalTarget,
  systemPrompt: string,
  instruction: string,
  maxTokens: number,
  timeoutMs = 180_000
): Promise<string> {
  const messages = systemPrompt
    ? [
        { role: "system", content: systemPrompt },
        { role: "user", content: instruction },
      ]
    : [{ role: "user", content: instruction }];
  const res = await fetch(`${t.engine.v1BaseUrl}/chat/completions`, {
    method: "POST",
    headers: t.engine.headers,
    body: JSON.stringify({
      ...engineChatExtras(t.engine.id),
      model: t.wireModel,
      messages,
      max_tokens: maxTokens,
      temperature: 0,
    }),
    // Generous: the first call also pays for loading the model into memory.
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Model rejected the request (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  return replyText(data.choices?.[0]?.message?.content);
}


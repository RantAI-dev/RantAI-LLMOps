/**
 * Server-side client for the speech engines (speech recognition and text to speech). Kept apart from
 * `engine-catalog.ts` on purpose: the chat engine pickers must never see a Whisper model, and a speech model is
 * not something Chat, Evals or the gateway's chat paths can use.
 *
 * Where the engine is: `SPEECH_ASR_BASE_URL` / `SPEECH_TTS_BASE_URL` (and `SPEECH_*_API_KEY`) when set; otherwise,
 * when the RantAI deployer is connected, the `rantai-asr` container it manages at http://asr:8000/v1 and the
 * `rantai-tts` container at http://tts:8300/v1; otherwise not configured.
 */
import { engineDeployerConfigured } from "@/lib/deployer-client";
import { DEMO_MODE } from "@/lib/demo";

export type SpeechKind = "asr" | "tts";

export class SpeechEngineError extends Error {
  constructor(
    message: string,
    readonly status = 502
  ) {
    super(message);
  }
}

const DEFAULT_ASR_BASE = "http://asr:8000/v1";
const DEFAULT_TTS_BASE = "http://tts:8300/v1";
const LIST_TIMEOUT_MS = 3000;
const TRANSCRIBE_TIMEOUT_MS = 120_000;
const SYNTHESIZE_TIMEOUT_MS = 60_000;

const clean = (v: string | undefined) => (v ?? "").trim().replace(/\/+$/, "");

export function speechEngine(kind: SpeechKind): { configured: boolean; v1BaseUrl: string; headers: Record<string, string> } {
  const prefix = kind === "asr" ? "SPEECH_ASR" : "SPEECH_TTS";
  const explicit = clean(process.env[`${prefix}_BASE_URL`]);
  // With the deployer connected both engines have a managed default (the containers it creates); otherwise explicit only.
  const v1BaseUrl = explicit || (engineDeployerConfigured() ? (kind === "asr" ? DEFAULT_ASR_BASE : DEFAULT_TTS_BASE) : "");
  const key = (process.env[`${prefix}_API_KEY`] ?? "").trim();
  return { configured: v1BaseUrl !== "", v1BaseUrl, headers: key ? { Authorization: `Bearer ${key}` } : {} };
}

export type SpeechModelList = { available: boolean; models: { id: string }[]; error?: string };

/** `GET {base}/models` with a short timeout. Never throws: an unreachable engine is `available: false`. */
export async function listSpeechModels(kind: SpeechKind): Promise<SpeechModelList> {
  const eng = speechEngine(kind);
  if (!eng.configured) return { available: false, models: [], error: "The speech engine is not configured." };
  if (DEMO_MODE) {
    const { DEMO_ASR_SERVED, DEMO_TTS_SERVED } = await import("@/lib/demo/speech");
    return { available: true, models: (kind === "asr" ? [DEMO_ASR_SERVED] : [...DEMO_TTS_SERVED]).map((id) => ({ id })) };
  }
  try {
    const res = await fetch(`${eng.v1BaseUrl}/models`, { headers: eng.headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) return { available: false, models: [], error: `The speech engine answered ${res.status}.` };
    const json = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
    const models = (json?.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string").map((id) => ({ id }));
    return { available: true, models };
  } catch {
    return { available: false, models: [], error: "The speech engine is not reachable (is it deployed and running?)." };
  }
}

/** The message of an engine error body: vLLM's `{"error":{"message"}}`, OpenAI-style `{"message"}` or plain text. */
export function engineErrorMessage(text: string, status: number): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
    const m = typeof j.error === "string" ? j.error : j.error?.message ?? j.message ?? j.detail;
    if (typeof m === "string" && m.trim()) return m.trim().slice(0, 500);
  } catch {
    /* not JSON */
  }
  return text.trim().slice(0, 500) || `The speech engine answered ${status}.`;
}

/** POST a WAV to `{base}/audio/transcriptions`. Throws SpeechEngineError (502 for engine errors and timeouts). */
export async function transcribe(input: {
  model: string;
  wav: Uint8Array;
  language?: string;
  prompt?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; latencyMs: number }> {
  const eng = speechEngine("asr");
  if (!eng.configured) throw new SpeechEngineError("The speech engine is not configured.", 503);
  if (DEMO_MODE) {
    const { DEMO_SAMPLE_TRANSCRIPT } = await import("@/lib/demo/speech");
    return { text: DEMO_SAMPLE_TRANSCRIPT, latencyMs: 172 };
  }
  const form = new FormData();
  form.set("file", new Blob([input.wav as BlobPart], { type: "audio/wav" }), "audio.wav");
  form.set("model", input.model);
  if (input.language) form.set("language", input.language);
  if (input.prompt) form.set("prompt", input.prompt);
  form.set("response_format", "json");
  form.set("temperature", "0");
  const signals = [AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS), ...(input.signal ? [input.signal] : [])];
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${eng.v1BaseUrl}/audio/transcriptions`, { method: "POST", headers: eng.headers, body: form, signal: AbortSignal.any(signals), cache: "no-store" });
  } catch (err) {
    if (input.signal?.aborted) throw new SpeechEngineError("The request was cancelled.", 499);
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new SpeechEngineError(timedOut ? `The speech engine did not answer within ${TRANSCRIBE_TIMEOUT_MS / 1000} s.` : "The speech engine is not reachable.", 502);
  }
  const text = await res.text();
  if (!res.ok) throw new SpeechEngineError(engineErrorMessage(text, res.status), 502);
  let json: { text?: unknown } | null = null;
  try {
    json = JSON.parse(text) as { text?: unknown };
  } catch {
    /* handled below */
  }
  if (typeof json?.text !== "string") throw new SpeechEngineError("The speech engine returned an answer without text.", 502);
  return { text: json.text.trim(), latencyMs: Date.now() - started };
}

export type SynthesizeResult = { wav: Uint8Array; latencyMs: number; audioSeconds: number; droppedChars: number };

/**
 * POST `{ model, input, speed?, seed? }` to `{base}/audio/speech` and return the WAV. `audioSeconds` and
 * `droppedChars` come from the engine's headers (0 when it does not send them). Throws SpeechEngineError
 * (502 for engine errors and timeouts, 499 when the caller cancelled). The text is never logged.
 */
export async function synthesize(input: {
  model: string;
  input: string;
  speed?: number;
  seed?: number;
  signal?: AbortSignal;
}): Promise<SynthesizeResult> {
  const eng = speechEngine("tts");
  if (!eng.configured) throw new SpeechEngineError("The text-to-speech engine is not configured.", 503);
  if (DEMO_MODE) throw new SpeechEngineError("The online demo does not generate audio.", 503);
  const body: Record<string, unknown> = { model: input.model, input: input.input, response_format: "wav" };
  if (input.speed !== undefined) body.speed = input.speed;
  if (input.seed !== undefined) body.seed = input.seed;
  const signals = [AbortSignal.timeout(SYNTHESIZE_TIMEOUT_MS), ...(input.signal ? [input.signal] : [])];
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${eng.v1BaseUrl}/audio/speech`, {
      method: "POST",
      headers: { ...eng.headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any(signals),
      cache: "no-store",
    });
  } catch (err) {
    if (input.signal?.aborted) throw new SpeechEngineError("The request was cancelled.", 499);
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new SpeechEngineError(timedOut ? `The text-to-speech engine did not answer within ${SYNTHESIZE_TIMEOUT_MS / 1000} s.` : "The text-to-speech engine is not reachable.", 502);
  }
  if (!res.ok) throw new SpeechEngineError(engineErrorMessage(await res.text(), res.status), 502);
  const wav = new Uint8Array(await res.arrayBuffer());
  if (wav.byteLength < 44) throw new SpeechEngineError("The text-to-speech engine returned an empty audio file.", 502);
  const num = (name: string) => {
    const n = Number(res.headers.get(name));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  return { wav, latencyMs: Date.now() - started, audioSeconds: num("X-Audio-Seconds"), droppedChars: Math.round(num("X-Dropped-Chars")) };
}

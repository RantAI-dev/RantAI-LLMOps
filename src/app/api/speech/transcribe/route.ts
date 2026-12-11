import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { listSpeechModels, SpeechEngineError, speechEngine, transcribe } from "@/lib/speech-engines";
import { parseWav, WavError } from "@/lib/wav";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A long recording on a loaded GPU can take a while.
export const maxDuration = 150;

const envNumber = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const ENVELOPE_BYTES = 64 * 1024;

/**
 * POST multipart: `file` (WAV PCM16/float32, the Playground converts before sending), `model` (one the engine
 * serves), `language` (optional, "id", "en"; "auto" or empty lets Whisper detect it), `prompt` (optional).
 * Answers `{ text, model, language, audioSeconds, latencyMs, rtf }`. The audio is passed on and never stored.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) {
    // No audio is read or sent anywhere: the demo answers with a fixed sample sentence, marked as such.
    const { DEMO_ASR_SERVED, DEMO_SAMPLE_TRANSCRIPT } = await import("@/lib/demo/speech");
    return Response.json({ text: DEMO_SAMPLE_TRANSCRIPT, model: DEMO_ASR_SERVED, language: "id", audioSeconds: 4.8, latencyMs: 172, rtf: 0.036, demo: true });
  }
  if (!speechEngine("asr").configured) {
    return Response.json({ error: "Speech recognition is not set up. Deploy a Whisper model in Deploy → Speech (or set SPEECH_ASR_BASE_URL)." }, { status: 503 });
  }
  const maxBytes = envNumber("SPEECH_MAX_UPLOAD_BYTES", 26_214_400);
  const maxSeconds = envNumber("SPEECH_MAX_SECONDS", 600);
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes + ENVELOPE_BYTES) {
    return Response.json({ error: `The audio is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Body must be multipart/form-data" }, { status: 400 });
  }
  const file = form.get("file");
  const model = form.get("model");
  if (!(file instanceof File)) return Response.json({ error: "`file` is required" }, { status: 400 });
  if (typeof model !== "string" || !model.trim()) return Response.json({ error: "`model` is required" }, { status: 400 });
  const rawLanguage = form.get("language");
  const language = typeof rawLanguage === "string" ? rawLanguage.trim().toLowerCase() : "";
  if (language && language !== "auto" && !/^[a-z]{2,3}$/.test(language)) {
    return Response.json({ error: '`language` must be a code like "id" or "en", or "auto"' }, { status: 400 });
  }
  const rawPrompt = form.get("prompt");
  const prompt = typeof rawPrompt === "string" ? rawPrompt.trim().slice(0, 500) : "";

  if (file.size > maxBytes) return Response.json({ error: `The audio is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` }, { status: 413 });
  const wav = new Uint8Array(await file.arrayBuffer());
  let audioSeconds: number;
  try {
    audioSeconds = parseWav(wav).durationSec;
  } catch (err) {
    const why = err instanceof WavError ? err.message : "unreadable";
    return Response.json({ error: `Convert to WAV first; the Playground does this automatically. (${why})` }, { status: 415 });
  }
  if (audioSeconds > maxSeconds) {
    return Response.json({ error: `The audio is ${Math.round(audioSeconds)} s long; the limit is ${maxSeconds} s.` }, { status: 413 });
  }

  const served = await listSpeechModels("asr");
  if (!served.available) return Response.json({ error: served.error ?? "The speech engine is not reachable." }, { status: 503 });
  if (!served.models.some((m) => m.id === model.trim())) {
    return Response.json({ error: `"${model}" is not served by the speech engine.${served.models.length ? ` It serves: ${served.models.map((m) => m.id).join(", ")}.` : ""}` }, { status: 400 });
  }

  try {
    const sent = language && language !== "auto" ? language : undefined;
    const out = await transcribe({ model: model.trim(), wav, language: sent, prompt: prompt || undefined, signal: req.signal });
    const rtf = audioSeconds > 0 ? out.latencyMs / 1000 / audioSeconds : 0;
    return Response.json({
      text: out.text,
      model: model.trim(),
      language: sent ?? "auto",
      audioSeconds: Math.round(audioSeconds * 100) / 100,
      latencyMs: out.latencyMs,
      rtf: Math.round(rtf * 1000) / 1000,
    });
  } catch (err) {
    if (err instanceof SpeechEngineError) return Response.json({ error: err.message }, { status: err.status === 499 ? 499 : err.status });
    return Response.json({ error: "Transcription failed" }, { status: 500 });
  }
}

import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { listSpeechModels, SpeechEngineError, speechEngine, synthesize } from "@/lib/speech-engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const MAX_CHARS = 1000;
const SPEED_MIN = 0.5;
const SPEED_MAX = 2;
const SEED_MAX = 2 ** 31 - 1;

/**
 * POST JSON `{ model, input, speed?, seed? }`: speaks `input` (up to 1000 characters) with one of the models the
 * text-to-speech engine serves and answers `audio/wav` (16-bit mono) with `X-Audio-Seconds`, `X-Synth-Ms` and
 * `X-Dropped-Chars` (characters the voice cannot say). The text is passed on and never stored or traced.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  // The online demo makes no audio (the voice models are not hosted there); the Playground shows a sample instead.
  if (DEMO_MODE) return Response.json({ error: "The online demo does not generate audio. On your server this speaks the text.", demo: true }, { status: 503 });
  if (!speechEngine("tts").configured) {
    return Response.json({ error: "Text to speech is not set up. Deploy a voice in Deploy → Speech (or set SPEECH_TTS_BASE_URL)." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  const b = body as Record<string, unknown>;
  const model = typeof b.model === "string" ? b.model.trim() : "";
  if (!model) return Response.json({ error: "`model` is required" }, { status: 400 });
  const input = typeof b.input === "string" ? b.input.trim() : "";
  if (!input) return Response.json({ error: "`input` is required: the text to speak" }, { status: 400 });
  if (input.length > MAX_CHARS) {
    return Response.json({ error: `The text is ${input.length} characters; the limit is ${MAX_CHARS}.` }, { status: 413 });
  }
  let speed: number | undefined;
  if (b.speed !== undefined && b.speed !== null && b.speed !== "") {
    speed = Number(b.speed);
    if (!Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
      return Response.json({ error: `\`speed\` must be a number between ${SPEED_MIN} and ${SPEED_MAX}` }, { status: 400 });
    }
  }
  let seed: number | undefined;
  if (b.seed !== undefined && b.seed !== null && b.seed !== "") {
    seed = Number(b.seed);
    if (!Number.isInteger(seed) || seed < 0 || seed > SEED_MAX) {
      return Response.json({ error: `\`seed\` must be an integer between 0 and ${SEED_MAX}` }, { status: 400 });
    }
  }

  const served = await listSpeechModels("tts");
  if (!served.available) return Response.json({ error: served.error ?? "The text-to-speech engine is not reachable." }, { status: 503 });
  if (!served.models.some((m) => m.id === model)) {
    return Response.json({ error: `"${model}" is not served by the text-to-speech engine.${served.models.length ? ` It serves: ${served.models.map((m) => m.id).join(", ")}.` : ""}` }, { status: 400 });
  }

  try {
    const out = await synthesize({ model, input, speed, seed, signal: req.signal });
    return new Response(out.wav as BodyInit, {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(out.wav.byteLength),
        "Cache-Control": "no-store",
        "X-Audio-Seconds": String(out.audioSeconds),
        "X-Synth-Ms": String(out.latencyMs),
        "X-Dropped-Chars": String(out.droppedChars),
      },
    });
  } catch (err) {
    if (err instanceof SpeechEngineError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: "Speech synthesis failed" }, { status: 500 });
  }
}

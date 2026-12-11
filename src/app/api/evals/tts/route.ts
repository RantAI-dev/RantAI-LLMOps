import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { logServerError } from "@/lib/log";
import { listSpeechModels, speechEngine } from "@/lib/speech-engines";
import { createTtsPredict, runTtsEval } from "@/lib/tts-eval-runner";
import { getTtsEvalSet, listTtsEvalSets, readTtsEvalRows, TtsEvalSetError } from "@/lib/tts-eval-set-store";
import { createTtsEvalRun, listTtsEvalRuns } from "@/lib/tts-eval-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SEED = 2_147_483_647;

/** History (newest first, without per-sentence cases) and the available text sets. */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const [runs, sets] = await Promise.all([listTtsEvalRuns(), listTtsEvalSets()]);
  return Response.json({ runs, sets });
}

/**
 * Start a text-to-speech eval: `{ model, setId, judgeModel, seed? }`. Every sentence of the text set is spoken by the
 * SERVED voice `model`, transcribed by the SERVED speech recognition model `judgeModel`, and the transcript is scored
 * against the sentence (CER, WER; see speech-metrics.ts). Refused when either engine is not configured or not
 * reachable (503), when either does not serve its model (400), or when the set is not there (404). The response
 * returns as soon as the run is queued; progress is written to the run store, so the page can be closed and reopened.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked({ runId: (await import("@/lib/demo/speech")).DEMO_TTS_BASE_RUN }); // opens the finished sample run
  let body: { model?: unknown; setId?: unknown; judgeModel?: unknown; seed?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body is not valid JSON" }, { status: 400 });
  }
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const setId = typeof body.setId === "string" ? body.setId.trim() : "";
  const judgeModel = typeof body.judgeModel === "string" ? body.judgeModel.trim() : "";
  if (!model) return Response.json({ error: "`model` is required" }, { status: 400 });
  if (!setId) return Response.json({ error: "`setId` is required" }, { status: 400 });
  if (!judgeModel) return Response.json({ error: "`judgeModel` is required" }, { status: 400 });
  let seed = 0;
  if (body.seed !== undefined && body.seed !== null && body.seed !== "") {
    seed = Number(body.seed);
    if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
      return Response.json({ error: `\`seed\` must be a whole number from 0 to ${MAX_SEED}` }, { status: 400 });
    }
  }
  if (!speechEngine("tts").configured) {
    return Response.json({ error: "Text to speech is not set up. Deploy a voice in Deploy → Speech (or set SPEECH_TTS_BASE_URL)." }, { status: 503 });
  }
  if (!speechEngine("asr").configured) {
    return Response.json({ error: "The eval needs a speech recognition model to listen to the voice. Deploy a Whisper model in Deploy → Speech (or set SPEECH_ASR_BASE_URL)." }, { status: 503 });
  }

  try {
    const set = await getTtsEvalSet(setId);
    if (!set) return Response.json({ error: "Text set not found" }, { status: 404 });
    const [voices, judges] = await Promise.all([listSpeechModels("tts"), listSpeechModels("asr")]);
    if (!voices.available) return Response.json({ error: voices.error ?? "The text-to-speech engine is not reachable right now" }, { status: 503 });
    if (!judges.available) return Response.json({ error: judges.error ?? "The speech recognition engine is not reachable right now" }, { status: 503 });
    if (!voices.models.some((m) => m.id === model)) {
      const names = voices.models.map((m) => m.id);
      return Response.json({ error: `"${model}" is not served by the text-to-speech engine right now. ${names.length ? `Served: ${names.join(", ")}.` : "Nothing is served."}` }, { status: 400 });
    }
    if (!judges.models.some((m) => m.id === judgeModel)) {
      const names = judges.models.map((m) => m.id);
      return Response.json({ error: `The judge "${judgeModel}" is not served by the speech recognition engine right now. ${names.length ? `Served: ${names.join(", ")}.` : "Nothing is served."}` }, { status: 400 });
    }
    const rows = await readTtsEvalRows(setId);
    if (!rows || rows.length === 0) return Response.json({ error: "The text set has no sentences" }, { status: 400 });

    const run = await createTtsEvalRun({ setId, setName: set.name, model, judgeModel, language: set.language, seed, total: rows.length });
    const predict = createTtsPredict({ model, judgeModel, language: set.language, seed });
    // Detached on purpose: the work continues after the response.
    void runTtsEval(run, rows, predict).catch((err) => logServerError("evals/tts detached", err));
    return Response.json({ runId: run.id });
  } catch (err) {
    if (err instanceof TtsEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    logServerError("evals/tts", err);
    return Response.json({ error: err instanceof Error ? err.message : "The eval failed to start" }, { status: 502 });
  }
}

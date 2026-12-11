import type { NextRequest } from "next/server";

import { createAsrEvalRun, listAsrEvalRuns } from "@/lib/asr-eval-store";
import { createAsrPredict, runAsrEval } from "@/lib/asr-eval-runner";
import { AsrEvalSetError, getAsrEvalSet, listAsrEvalSets, readAsrEvalRows } from "@/lib/asr-eval-set-store";
import { guardApi } from "@/lib/auth";
import { logServerError } from "@/lib/log";
import { listSpeechModels, speechEngine } from "@/lib/speech-engines";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** History (newest first, without per-clip cases) and the available test sets. */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const [runs, sets] = await Promise.all([listAsrEvalRuns(), listAsrEvalSets()]);
  return Response.json({ runs, sets });
}

/**
 * Start a speech recognition eval: `{ model, setId }`. Every clip of the test set is sent to the SERVED model and
 * the transcripts are scored against the reference (WER, CER; see speech-metrics.ts). Refused when the speech
 * engine is not configured (503) or does not serve the model (400), or the set is not there (404). The response
 * returns as soon as the run is queued; progress is written to the run store, so the page can be closed and reopened.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked({ runId: (await import("@/lib/demo/speech")).DEMO_ASR_FT_RUN }); // opens the finished sample run
  let body: { model?: unknown; setId?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body is not valid JSON" }, { status: 400 });
  }
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const setId = typeof body.setId === "string" ? body.setId.trim() : "";
  if (!model) return Response.json({ error: "`model` is required" }, { status: 400 });
  if (!setId) return Response.json({ error: "`setId` is required" }, { status: 400 });
  if (!speechEngine("asr").configured) {
    return Response.json({ error: "Speech recognition is not set up. Deploy a Whisper model in Deploy → Speech (or set SPEECH_ASR_BASE_URL)." }, { status: 503 });
  }

  try {
    const set = await getAsrEvalSet(setId);
    if (!set) return Response.json({ error: "Test set not found" }, { status: 404 });
    const served = await listSpeechModels("asr");
    if (!served.available) return Response.json({ error: served.error ?? "The speech engine is not reachable right now" }, { status: 503 });
    if (!served.models.some((m) => m.id === model)) {
      const names = served.models.map((m) => m.id);
      return Response.json({ error: `"${model}" is not served by the speech engine right now. ${names.length ? `Served: ${names.join(", ")}.` : "Nothing is served."}` }, { status: 400 });
    }
    const rows = await readAsrEvalRows(setId);
    if (!rows || rows.length === 0) return Response.json({ error: "The test set has no rows" }, { status: 400 });

    const run = await createAsrEvalRun({ setId, setName: set.name, model, language: set.language, total: rows.length });
    const predict = createAsrPredict({ model, setId, language: set.language });
    // Detached on purpose: the work continues after the response.
    void runAsrEval(run, rows, predict).catch((err) => logServerError("evals/asr detached", err));
    return Response.json({ runId: run.id });
  } catch (err) {
    if (err instanceof AsrEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    logServerError("evals/asr", err);
    return Response.json({ error: err instanceof Error ? err.message : "The eval failed to start" }, { status: 502 });
  }
}

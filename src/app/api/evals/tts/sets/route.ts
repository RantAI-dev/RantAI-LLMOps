import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { createTtsEvalSet, listTtsEvalSets, TtsEvalSetError, ttsEvalLimits, ttsEvalSetWarning } from "@/lib/tts-eval-set-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  return Response.json({ sets: await listTtsEvalSets() });
}

/** Multipart framing and the text fields on top of the file's own bytes. */
const ENVELOPE_BYTES = 64 * 1024;

/**
 * Add a text set. Multipart: `file` (JSONL, one sentence per line: `{"text": "..."}` or `{"id": "...", "text": "..."}`),
 * `name`, `language` (a code like "id", default "id"). Answers `{ set, warning }`; `warning` is set when some sentences
 * have numbers in them (the voice reads them as words but the score compares the text as written).
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const lim = ttsEvalLimits();
  if (Number(req.headers.get("content-length") ?? 0) > lim.maxBytes + ENVELOPE_BYTES) {
    return Response.json({ error: `The file can be at most ${Math.round(lim.maxBytes / 1024)} KB` }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Send the text set as multipart form data (file, name, language)" }, { status: 400 });
  }
  const name = String(form.get("name") ?? "").trim();
  const language = String(form.get("language") ?? "id").trim();
  const file = form.get("file");
  if (!name) return Response.json({ error: "Text set name is required" }, { status: 400 });
  if (!(file instanceof File)) return Response.json({ error: "A JSONL file is required" }, { status: 400 });
  if (file.size > lim.maxBytes) return Response.json({ error: `The file can be at most ${Math.round(lim.maxBytes / 1024)} KB` }, { status: 413 });
  try {
    const set = await createTtsEvalSet({ name, language, jsonl: new Uint8Array(await file.arrayBuffer()), limits: lim });
    return Response.json({ set, warning: ttsEvalSetWarning(set) });
  } catch (err) {
    if (err instanceof TtsEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: err instanceof Error ? err.message : "Failed to add the text set" }, { status: 502 });
  }
}

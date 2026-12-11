import type { NextRequest } from "next/server";

import { asrEvalLimits, AsrEvalSetError, createAsrEvalSetFromZip, listAsrEvalSets } from "@/lib/asr-eval-set-store";
import { guardApi } from "@/lib/auth";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  return Response.json({ sets: await listAsrEvalSets() });
}

/** Multipart framing and the text fields on top of the ZIP's own bytes. */
const ENVELOPE_BYTES = 1024 * 1024;
/** next.config.ts buffers request bodies up to 110 MB and silently cuts the rest, so a ZIP is refused before that. */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * Add a speech test set. Multipart: `zip` (a ZIP the browser has already normalised: `test.jsonl` or `train.jsonl`
 * with the rows to score, `audio/*.wav` at 16 kHz mono), `name`, `language` (a code like "id"). Every row becomes a
 * test clip. Answers `{ set }`.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const lim = asrEvalLimits();
  const cap = Math.min(lim.maxBytes, MAX_UPLOAD_BYTES);
  // Refuse an oversized upload before buffering it.
  if (Number(req.headers.get("content-length") ?? 0) > cap + ENVELOPE_BYTES) {
    return Response.json({ error: `The ZIP can be at most ${Math.round(cap / 1024 / 1024)} MB` }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Send the test set as multipart form data (zip, name, language)" }, { status: 400 });
  }
  const name = String(form.get("name") ?? "").trim();
  const language = String(form.get("language") ?? "id").trim();
  const file = form.get("zip") ?? form.get("file");
  if (!name) return Response.json({ error: "Test set name is required" }, { status: 400 });
  if (!(file instanceof File)) return Response.json({ error: "A ZIP file is required" }, { status: 400 });
  if (file.size > cap) return Response.json({ error: `The ZIP can be at most ${Math.round(cap / 1024 / 1024)} MB` }, { status: 413 });
  try {
    const set = await createAsrEvalSetFromZip({ name, language, zip: new Uint8Array(await file.arrayBuffer()), limits: lim });
    return Response.json({ set });
  } catch (err) {
    if (err instanceof AsrEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: err instanceof Error ? err.message : "Failed to add the test set" }, { status: 502 });
  }
}

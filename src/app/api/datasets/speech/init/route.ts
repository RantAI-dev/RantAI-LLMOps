import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { initSpeechDataset, speechDestinationFrom, speechErrorResponse } from "@/lib/speech-dataset";
import { isSpeechPurpose } from "@/lib/speech-schema";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Step 1 of a speech-dataset upload: open an empty dataset. JSON body
 * `{ name, purpose?: "asr" | "tts", destination?: "workspace" | "s3", bucket?, prefix? }` -> `{ id, ref }`.
 * Refuses a name that is taken (409). Follow with `POST /api/datasets/speech/<id>/files` (WAV clips, in
 * batches) and `.../complete` (train.jsonl, eval.jsonl); `DELETE /api/datasets/speech/<id>` cancels. The same
 * `destination`, `bucket` and `prefix` go on every later call as query parameters.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  let body: { name?: unknown; purpose?: unknown; destination?: unknown; bucket?: unknown; prefix?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  try {
    const dest = speechDestinationFrom((k) => str(body[k as keyof typeof body]));
    const purpose = body.purpose === undefined ? undefined : isSpeechPurpose(body.purpose) ? body.purpose : null;
    if (purpose === null) return Response.json({ error: 'purpose must be "asr" or "tts"' }, { status: 400 });
    return Response.json(await initSpeechDataset({ name: str(body.name) ?? "", destination: dest, purpose }));
  } catch (err) {
    return speechErrorResponse(err);
  }
}

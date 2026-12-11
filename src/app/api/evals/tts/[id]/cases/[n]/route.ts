import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE, DEMO_NOTE } from "@/lib/demo";
import { isTtsRating } from "@/lib/tts-eval";
import { rateTtsEvalCase, readTtsEvalRun, TtsRatingError } from "@/lib/tts-eval-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rate how natural one sentence sounded: `{ rating: 1 | 2 | 3 | 4 | 5 }`, or `{ rating: null }` to clear it. This is
 * a person's opinion kept next to the automatic scores (MOS-lite); it never changes them. Only a finished run can be
 * rated. Answers `{ report }` with the updated mean.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; n: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id, n: rawN } = await params;
  if (DEMO_MODE) {
    // Nothing is saved: answer with the run's report as it is, so the page keeps working.
    const run = await readTtsEvalRun(id);
    return Response.json({ report: run?.report ?? null, demo: true, note: DEMO_NOTE });
  }
  if (!/^\d{1,6}$/.test(rawN)) return Response.json({ error: "The sentence number must be a whole number" }, { status: 400 });
  let body: { rating?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body is not valid JSON" }, { status: 400 });
  }
  if (body.rating !== null && !isTtsRating(body.rating)) return Response.json({ error: "`rating` must be a whole number from 1 to 5, or null" }, { status: 400 });
  try {
    const report = await rateTtsEvalCase(id, Number(rawN), body.rating);
    return Response.json({ report });
  } catch (err) {
    if (err instanceof TtsRatingError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

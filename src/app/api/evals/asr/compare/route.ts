import type { NextRequest } from "next/server";

import { readAsrEvalRun } from "@/lib/asr-eval-store";
import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { AsrCompareError, compareAsrRuns } from "@/lib/speech-metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `?a=<run>&b=<run>`: run `b` (usually the fine-tune) against run `a` (usually the base) on the same set: the
 * WER and CER difference, its 95% interval, and the clips that improved or got worse. Refused (400) when the runs
 * used different sets; both runs must be finished.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const q = req.nextUrl.searchParams;
  const aId = q.get("a") ?? "";
  const bId = q.get("b") ?? "";
  if (!aId || !bId) return Response.json({ error: "Give two runs: ?a=<run>&b=<run>" }, { status: 400 });
  try {
    const [a, b] = await Promise.all([readAsrEvalRun(aId), readAsrEvalRun(bId)]);
    if (!a || !b) return Response.json({ error: "Run not found" }, { status: 404 });
    if (a.status !== "done" || b.status !== "done") return Response.json({ error: "Both runs must be finished to be compared" }, { status: 409 });
    // The online demo keeps no per-clip rows for its runs: it answers with the measured comparison.
    const comparison = DEMO_MODE ? (await import("@/lib/demo/speech")).demoAsrComparison() : compareAsrRuns(a, b);
    return Response.json({ comparison, a: { id: a.id, model: a.model, setName: a.setName }, b: { id: b.id, model: b.model, setName: b.setName } });
  } catch (err) {
    if (err instanceof AsrCompareError) return Response.json({ error: err.message }, { status: 400 });
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

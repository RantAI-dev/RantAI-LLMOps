import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { compareTtsRuns, TtsCompareError } from "@/lib/speech-metrics";
import { readTtsEvalRun } from "@/lib/tts-eval-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `?a=<run>&b=<run>`: run `b` (usually the fine-tune) against run `a` (usually the base voice) on the same text set:
 * the CER and WER difference, the 95% interval of the CER difference, and the sentences that improved or got worse.
 * Refused (400) when the runs used different text sets or different judge models; both runs must be finished.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const q = req.nextUrl.searchParams;
  const aId = q.get("a") ?? "";
  const bId = q.get("b") ?? "";
  if (!aId || !bId) return Response.json({ error: "Give two runs: ?a=<run>&b=<run>" }, { status: 400 });
  try {
    const [a, b] = await Promise.all([readTtsEvalRun(aId), readTtsEvalRun(bId)]);
    if (!a || !b) return Response.json({ error: "Run not found" }, { status: 404 });
    if (a.status !== "done" || b.status !== "done") return Response.json({ error: "Both runs must be finished to be compared" }, { status: 409 });
    // The online demo keeps no per-clip rows for its runs: it answers with the measured comparison.
    const comparison = DEMO_MODE ? (await import("@/lib/demo/speech")).demoTtsComparison() : compareTtsRuns(a, b);
    const brief = (r: typeof a) => ({ id: r.id, model: r.model, judgeModel: r.judgeModel, setName: r.setName });
    return Response.json({ comparison, a: brief(a), b: brief(b) });
  } catch (err) {
    if (err instanceof TtsCompareError) return Response.json({ error: err.message }, { status: 400 });
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

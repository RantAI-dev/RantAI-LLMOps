import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { buildUnifiedLeaderboard } from "@/lib/benchmark-leaderboard";
import { listBenchmarks } from "@/lib/cpu-bench-store";
import { DEMO_MODE } from "@/lib/demo";
import { listEvalRuns } from "@/lib/eval-run-store";
import { fetchEvalJobs } from "@/lib/evals";
import { readRecentEvents } from "@/lib/inference-log-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Unified read-only leaderboard combining LM-Eval jobs, Peregrine CPU benchmarks,
 * and Grounding evaluations with comparability flags and observed serving speed.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const [evalJobs, cpuBenches, groundingRuns, inferenceEvents] = await Promise.all([
    DEMO_MODE ? Promise.resolve([]) : fetchEvalJobs().catch(() => []),
    listBenchmarks().catch(() => []),
    listEvalRuns().catch(() => []),
    readRecentEvents(2000).catch(() => []),
  ]);

  const entries = buildUnifiedLeaderboard({
    evalJobs,
    cpuBenches,
    groundingRuns,
    inferenceEvents,
  });

  return Response.json(
    { entries, sample: DEMO_MODE },
    { headers: { "Cache-Control": "no-store" } }
  );
}

import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { getEngineMetricsHistory } from "@/lib/engine-metrics-history";
import { readRecentEvents } from "@/lib/inference-log-store";
import { computeTracesAnalytics, parseAnalyticsWindow } from "@/lib/traces-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Aggregated latency percentiles, phase split, time-series buckets, and
 * per-model breakdown computed from real inference logs plus live engine
 * metrics history. Metadata/metrics only — never exposes prompt or reply text.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const window = parseAnalyticsWindow(sp.get("window"));
  const engine = sp.get("engine") || "all";
  const model = sp.get("model") || "all";

  const events = await readRecentEvents(5000);
  const analytics = computeTracesAnalytics(events, { window, engine, model });
  const engineHistory = getEngineMetricsHistory(120);

  return Response.json(
    {
      analytics,
      engineHistory,
      sample: DEMO_MODE,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

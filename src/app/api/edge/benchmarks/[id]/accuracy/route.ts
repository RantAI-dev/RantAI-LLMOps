import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readJsonObject } from "@/lib/api-json";
import { readClassEvalRun } from "@/lib/classification-eval-store";
import { buildAccuracyLink } from "@/lib/cpu-bench";
import { readBenchmark, setBenchAccuracy } from "@/lib/cpu-bench-store";
import { readEvalRun } from "@/lib/eval-run-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Link two finished eval runs to a benchmark: `{ kind: "classification" | "grounding", cpuRunId, refRunId }`.
 * The CPU run must have been served by Peregrine and both must have asked the same questions; runs are not
 * started here (that stays on the Evaluate page). Answers 404 / 409 / 422 with the reason when they do not fit.
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (!ID_RE.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;
  const { kind, cpuRunId, refRunId } = b;
  if (kind !== "classification" && kind !== "grounding") {
    return Response.json({ error: "kind must be classification or grounding" }, { status: 400 });
  }
  if (typeof cpuRunId !== "string" || typeof refRunId !== "string" || !ID_RE.test(cpuRunId) || !ID_RE.test(refRunId)) {
    return Response.json({ error: "cpuRunId and refRunId are required" }, { status: 400 });
  }
  if (!(await readBenchmark(id))) return Response.json({ error: "Benchmark not found" }, { status: 404 });

  const read = kind === "classification" ? readClassEvalRun : readEvalRun;
  const [cpuRun, refRun] = await Promise.all([read(cpuRunId), read(refRunId)]);
  if (!cpuRun) return Response.json({ error: "The CPU run was not found" }, { status: 404 });
  if (!refRun) return Response.json({ error: "The reference run was not found" }, { status: 404 });

  const link = buildAccuracyLink(kind, cpuRun, refRun);
  if (!link.ok) return Response.json({ error: link.error }, { status: link.status });
  const benchmark = await setBenchAccuracy(id, link.accuracy);
  if (!benchmark) return Response.json({ error: "Benchmark not found" }, { status: 404 });
  return Response.json({ benchmark });
}

/** Remove the link. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (!ID_RE.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  const benchmark = await setBenchAccuracy(id, null);
  if (!benchmark) return Response.json({ error: "Benchmark not found" }, { status: 404 });
  return Response.json({ benchmark });
}

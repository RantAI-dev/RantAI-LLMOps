import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { probeEdge } from "@/lib/edge-probe";
import { getMachine, recordProbe } from "@/lib/edge-machine-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Probe a machine now (GET /health, then GET /v1/models, 3 s each) and keep the outcome as its last probe.
 * An unreachable machine is a normal answer here (`machine.lastProbe.ok === false` with the reason), not an error.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  const rec = await getMachine(id);
  if (!rec) return Response.json({ error: "Machine not found" }, { status: 404 });
  const probe = await probeEdge(rec.url, rec.token);
  const machine = await recordProbe(id, probe);
  if (!machine) return Response.json({ error: "Machine not found" }, { status: 404 });
  return Response.json({ machine });
}

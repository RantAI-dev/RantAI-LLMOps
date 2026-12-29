import type { NextRequest } from "next/server";
import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { DeployerClientError, engineDeployerCall } from "@/lib/deployer-client";
import { InspectionError } from "@/lib/model-inspector";
import { parseInspectQuery } from "@/lib/model-inspector-service";
import { resolveInspectionSource } from "@/lib/model-inspector-source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const denied = await guardApi(req); if (denied) return denied;
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (DEMO_MODE) return Response.json({ error: "INSPECTION_UNAVAILABLE_IN_DEMO" }, { status: 422, headers });
  try {
    const params = req.nextUrl.searchParams; const query = parseInspectQuery(params);
    const source = await resolveInspectionSource(params.get("modelId") ?? "");
    const candidate = query.action === "compare" || (query.action === "tile" && params.has("candidateId")) ? await resolveInspectionSource(params.get("candidateId") ?? "") : undefined;
    const result = await engineDeployerCall("/models/inspect", { source, query, ...(candidate ? { candidate } : {}) }, { timeoutMs: 35_000 });
    return Response.json(result.json, { headers });
  } catch (e) {
    const status = e instanceof InspectionError || e instanceof DeployerClientError ? e.status : 502;
    // Never return upstream paths, metadata, stack traces or credentials.
    const message = e instanceof InspectionError ? e.code : e instanceof DeployerClientError && /^[A-Z_]+$/.test(e.message) ? e.message : "INSPECTOR_BACKEND_UNAVAILABLE";
    return Response.json({ error: message }, { status, headers });
  }
}

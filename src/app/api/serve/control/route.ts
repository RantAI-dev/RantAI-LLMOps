import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import { ENGINE_IDS, isEngineId } from "@/lib/engine-catalog";
import type { EngineControlResult } from "@/lib/engine-deployer-types";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Start or stop one of the 4 managed inference engine containers via
 * `rantai-deployer` (`POST /engines/start` or `POST /engines/stop`).
 *
 * Guardrails (memory buffer >= 8 GiB, disk >= 20 GiB, Peregrine CPU cap <= 8 cores,
 * strict 4-container allowlist, single-op mutex) are enforced inside the deployer.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked({ capacity: (await import("@/lib/demo/deployer")).demoCapacity() });
  if (!engineDeployerConfigured()) {
    return Response.json(
      { error: "Engine control requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const { engine, action } = body as { engine?: unknown; action?: unknown };
  if (typeof engine !== "string" || !isEngineId(engine)) {
    return Response.json({ error: `engine must be one of: ${ENGINE_IDS.join(", ")}` }, { status: 400 });
  }
  if (action !== "start" && action !== "stop") {
    return Response.json({ error: 'action must be "start" or "stop"' }, { status: 400 });
  }

  try {
    const path = action === "start" ? "/engines/start" : "/engines/stop";
    const { status, json } = await engineDeployerCall<EngineControlResult>(path, { engine }, { timeoutMs: 45_000 });
    return Response.json(json, { status });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json(
        { error: err.message, ...(err.violations?.length ? { violations: err.violations } : {}) },
        { status: err.status }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Engine control failed" },
      { status: 500 }
    );
  }
}

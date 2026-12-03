import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { CapacityApiResponse, HostCapacity } from "@/lib/engine-deployer-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Real-time host capacity (unified RAM/VRAM, CPU, disk, guardrails) and managed
 * status of the 4 inference engines from `rantai-deployer`.
 *
 * When the deployer is not configured (no DEPLOYER_URL / DUO_DEPLOYER_URL), returns
 * `{ configured: false, reachable: false, capacity: null }` with HTTP 200 so the
 * Deployments page degrades gracefully without showing an error.
 */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (!engineDeployerConfigured()) {
    const body: CapacityApiResponse = { configured: false, reachable: false, capacity: null };
    return Response.json(body);
  }
  try {
    const { json } = await engineDeployerCall<HostCapacity>("/capacity", undefined, { timeoutMs: 15_000 });
    const body: CapacityApiResponse = { configured: true, reachable: true, capacity: json };
    return Response.json(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to reach deployer";
    const body: CapacityApiResponse = {
      configured: true,
      reachable: false,
      error: msg,
      capacity: null,
    };
    return Response.json(body, { status: err instanceof DeployerClientError && err.status === 401 ? 502 : 200 });
  }
}

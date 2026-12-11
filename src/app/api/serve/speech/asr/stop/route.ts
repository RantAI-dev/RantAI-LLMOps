import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DeployerClientError, engineDeployerCall, engineDeployerConfigured } from "@/lib/deployer-client";
import type { AsrDeployStatus } from "@/lib/engine-deployer-types";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST -> stop the speech engine. Its container is kept, so it can be started again without a new download. */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked((await import("@/lib/demo/deployer")).demoAsrStatus());
  if (!engineDeployerConfigured()) {
    return Response.json({ error: "Stopping the speech engine requires rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN)." }, { status: 503 });
  }
  try {
    const { json } = await engineDeployerCall<AsrDeployStatus>("/engines/asr/stop", {}, { timeoutMs: 45_000 });
    return Response.json(json);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Could not stop the speech engine" },
      { status: err instanceof DeployerClientError ? err.status : 500 }
    );
  }
}

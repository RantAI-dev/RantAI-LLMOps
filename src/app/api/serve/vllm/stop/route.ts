import { stopVllmDeployment } from "@/lib/serve-vllm";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST — stop the running vLLM serve task and clear the deployment. */
export async function POST() {
  if (DEMO_MODE) return demoWriteBlocked();

  const ok = await stopVllmDeployment();
  return Response.json({ ok });
}

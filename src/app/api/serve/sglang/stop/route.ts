import { stopSglangDeployment } from "@/lib/serve-sglang-container";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST — stop the managed SGLang container and clear the deployment. */
export async function POST() {
  if (DEMO_MODE) return demoWriteBlocked();

  const ok = await stopSglangDeployment();
  return Response.json({ ok });
}

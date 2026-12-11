import type { NextRequest } from "next/server";

import { AsrEvalSetError, deleteAsrEvalSet } from "@/lib/asr-eval-set-store";
import { guardApi } from "@/lib/auth";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  try {
    await deleteAsrEvalSet(id);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof AsrEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: "Could not delete the test set" }, { status: 502 });
  }
}

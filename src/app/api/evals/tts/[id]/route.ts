import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { deleteTtsEvalRun, readTtsEvalRun } from "@/lib/tts-eval-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One text-to-speech eval run, including its per-sentence cases. Polled while running. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id } = await params;
  try {
    const run = await readTtsEvalRun(id);
    if (!run) return Response.json({ error: "Run not found" }, { status: 404 });
    return Response.json({ run });
  } catch {
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

/** Delete a run and the audio it kept. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  try {
    await deleteTtsEvalRun(id);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

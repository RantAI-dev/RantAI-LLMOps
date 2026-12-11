import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { abortSpeechDataset, speechDestinationFrom, speechErrorResponse } from "@/lib/speech-dataset";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cancel an upload that has not completed: deletes what was stored so far. Only works on a dataset opened by
 * `init` and not yet completed (a finished dataset is deleted from the Datasets page). Query: `destination`,
 * `bucket`, `prefix` as given to `init`.
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  try {
    await abortSpeechDataset({ id, destination: speechDestinationFrom((k) => req.nextUrl.searchParams.get(k)) });
    return Response.json({ ok: true });
  } catch (err) {
    return speechErrorResponse(err);
  }
}

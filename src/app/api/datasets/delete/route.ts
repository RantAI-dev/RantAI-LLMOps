import type { NextRequest } from "next/server";

import { deleteDataset } from "@/lib/finetune";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Delete a local dataset by id. */
export async function POST(req: NextRequest) {
  if (DEMO_MODE) return demoWriteBlocked();

  let body: { datasetId?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.datasetId) {
    return Response.json({ error: "`datasetId` is required" }, { status: 400 });
  }
  const ok = await deleteDataset(body.datasetId);
  if (!ok) {
    return Response.json({ ok: false, error: "Transformer Lab rejected the dataset deletion" }, { status: 502 });
  }
  return Response.json({ ok: true });
}

import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";
import { readJsonObject } from "@/lib/api-json";
import { exportLinkPath, LINK_TTL_SECONDS, linkSecret, publicOrigin, signExportLink } from "@/lib/edge-link";
import { isExportQuant } from "@/lib/export-names";
import { fetchTrainingJob, fineTuneTag } from "@/lib/finetune";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Make a one-hour download link for a fine-tune's GGUF export: `{ fineTuneJobId, quant }` -> `{ url, expiresAt }`.
 * Whoever holds the link can download that one file until it expires (the download route checks the signature,
 * since the machine fetching it has no login). The export itself is read by the deployer when the link is used.
 */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;
  const id = typeof b.fineTuneJobId === "string" || typeof b.fineTuneJobId === "number" ? String(b.fineTuneJobId) : "";
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "fineTuneJobId is invalid" }, { status: 400 });
  if (!isExportQuant(b.quant)) return Response.json({ error: "quant must be one of q8_0, f16, bf16, q4_k_m, q5_k_m" }, { status: 400 });

  if (DEMO_MODE) {
    // An example of what the link looks like, valid for nothing: the signature is fake and downloads are off.
    const { demoSignedLink } = await import("@/lib/demo/edge");
    const origin = new URL(req.url).origin;
    return Response.json({ ...demoSignedLink(origin, "ft-demo", String(b.quant)), demo: true });
  }
  const secret = linkSecret();
  if (!secret) return Response.json({ error: "Download links need EDGE_LINK_SECRET (or AUTH_SECRET) to be set on the server." }, { status: 503 });
  const origin = publicOrigin(req);
  if (!origin) return Response.json({ error: "Could not work out this server's public address. Set PUBLIC_BASE_URL." }, { status: 503 });

  const job = await fetchTrainingJob(id);
  if (!job) return Response.json({ error: `Fine-tune job ${id} not found` }, { status: 404 });
  if (!["COMPLETE", "COMPLETED"].includes(job.status.toUpperCase())) {
    return Response.json({ error: `Fine-tune job ${id} has not finished (${job.status})` }, { status: 409 });
  }
  if (job.kind) return Response.json({ error: "Only text fine-tunes have a GGUF export Peregrine can run." }, { status: 422 });

  const parts = signExportLink({ tag: fineTuneTag(job.name, job.id), quant: b.quant }, secret);
  return Response.json({
    url: origin + exportLinkPath(parts),
    expiresAt: parts.exp * 1000,
    ttlSeconds: LINK_TTL_SECONDS,
    tag: parts.tag,
    quant: parts.quant,
  });
}

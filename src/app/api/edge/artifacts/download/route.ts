import type { NextRequest } from "next/server";

import { DEMO_MODE } from "@/lib/demo";
import { DeployerClientError, deployerExportStream } from "@/lib/deployer-client";
import { linkSecret, verifyExportLink } from "@/lib/edge-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Download a fine-tune's GGUF export through a signed, expiring link (made by POST /api/edge/artifacts/sign).
 * This is the ONE route the login gate lets through without a session (src/proxy.ts): the machine that
 * fetches it has no cookie, so the link itself is the credential. It is checked here, before anything else:
 * a missing, forged or expired signature is a 401 and touches nothing. The file streams from the deployer
 * (which reads the Transformer Lab volume read-only); nothing is buffered here.
 */
export async function GET(req: NextRequest) {
  if (DEMO_MODE) return Response.json({ error: "Downloads are disabled in the online demo." }, { status: 404 });
  const secret = linkSecret();
  if (!secret) return Response.json({ error: "Download links are not configured on this server." }, { status: 503 });
  const q = req.nextUrl.searchParams;
  const check = verifyExportLink({ tag: q.get("tag"), quant: q.get("quant"), exp: q.get("exp"), sig: q.get("sig") }, secret);
  // One answer for every failure: a prober learns nothing about which part was wrong.
  if (!check.ok) return Response.json({ error: "This download link is invalid or has expired." }, { status: 401 });

  try {
    const upstream = await deployerExportStream(check.tag, check.quant, req.signal);
    const headers = new Headers({
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": upstream.headers.get("content-disposition") ?? `attachment; filename="${check.tag}.${check.quant}.gguf"`,
    });
    const length = upstream.headers.get("content-length");
    if (length) headers.set("Content-Length", length);
    return new Response(upstream.body, { status: 200, headers });
  } catch (err) {
    if (err instanceof DeployerClientError) {
      return Response.json({ error: err.message }, { status: err.status === 401 ? 502 : err.status });
    }
    return Response.json({ error: "The export could not be read." }, { status: 502 });
  }
}

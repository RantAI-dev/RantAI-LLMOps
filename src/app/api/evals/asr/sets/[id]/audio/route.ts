import type { NextRequest } from "next/server";

import { AsrEvalSetError, readAsrEvalAudio } from "@/lib/asr-eval-set-store";
import { guardApi } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One clip of a test set, for the player in the case table: `?path=audio/0001.wav`. The path is validated (under audio/, .wav, no `..`). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id } = await params;
  const rel = req.nextUrl.searchParams.get("path") ?? "";
  try {
    const bytes = await readAsrEvalAudio(id, rel);
    if (!bytes) return Response.json({ error: "Clip not found" }, { status: 404 });
    return new Response(bytes as BodyInit, {
      headers: { "Content-Type": "audio/wav", "Content-Length": String(bytes.byteLength), "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
    });
  } catch (err) {
    if (err instanceof AsrEvalSetError) return Response.json({ error: err.message }, { status: err.status });
    return Response.json({ error: "Could not read the clip" }, { status: 502 });
  }
}

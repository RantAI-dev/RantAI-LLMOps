import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readTtsEvalAudio, readTtsEvalRun } from "@/lib/tts-eval-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the voice said for one sentence of a run, for the player in the case table: `?n=3` (the sentence's position in the set). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id } = await params;
  const raw = req.nextUrl.searchParams.get("n") ?? "";
  if (!/^\d{1,6}$/.test(raw)) return Response.json({ error: "`n` must be a whole number (the sentence's position, from 0)" }, { status: 400 });
  const n = Number(raw);
  try {
    const run = await readTtsEvalRun(id);
    if (!run) return Response.json({ error: "Run not found" }, { status: 404 });
    const bytes = await readTtsEvalAudio(id, n);
    if (!bytes) return Response.json({ error: "Audio not found" }, { status: 404 });
    return new Response(bytes as BodyInit, {
      headers: { "Content-Type": "audio/wav", "Content-Length": String(bytes.byteLength), "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return Response.json({ error: "Invalid run id" }, { status: 400 });
  }
}

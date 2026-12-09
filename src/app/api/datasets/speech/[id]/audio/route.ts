import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readSpeechAudio } from "@/lib/speech-dataset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One clip of a stored speech dataset, for the players in the dataset detail. Workspace datasets only. `path`
 * must be `audio/<...>.wav` with no `..`; what is sent is the file's own bytes as `audio/wav`, and anything that
 * is not a WAV is a 404.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id } = await params;
  const path = req.nextUrl.searchParams.get("path") ?? "";
  let bytes: Uint8Array | null = null;
  try {
    bytes = await readSpeechAudio(id, path);
  } catch {
    bytes = null;
  }
  if (!bytes) return Response.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

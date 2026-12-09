import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { openJobSample, TTS_SAMPLE_NAME } from "@/lib/finetune-artifacts";
import { logServerError } from "@/lib/log";
import { JOB_ID } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One sample WAV of a job, streamed as `audio/wav`. Only the two sample names are served; anything else is 400. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; name: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id, name: rawName } = await ctx.params;
  if (!JOB_ID.test(id)) return Response.json({ error: "Invalid job id" }, { status: 400 });
  let name: string;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    return Response.json({ error: "Invalid sample name" }, { status: 400 });
  }
  if (!TTS_SAMPLE_NAME.test(name)) return Response.json({ error: "Invalid sample name" }, { status: 400 });
  try {
    const res = await openJobSample(id, name);
    return res ?? Response.json({ error: "Sample not found" }, { status: 404 });
  } catch (err) {
    logServerError("finetune sample", err);
    return Response.json({ error: "Could not read the sample" }, { status: 502 });
  }
}

import type { NextRequest } from "next/server";

import { fetchJobSamples } from "@/lib/finetune-artifacts";
import { guardApi } from "@/lib/auth";
import { JOB_ID } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The audio samples (`sample_*_before_training.wav` / `..._after_training.wav`) a fine-tune job saved; `{ samples: [] }` when it saved none. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!JOB_ID.test(id)) return Response.json({ error: "Invalid job id" }, { status: 400 });
  return Response.json({ samples: await fetchJobSamples(id) });
}

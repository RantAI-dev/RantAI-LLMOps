import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { completeSpeechDataset, speechDestinationFrom, speechErrorResponse } from "@/lib/speech-dataset";
import { VISION_JSONL_MAX_BYTES } from "@/lib/vision-limits";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Step 3: finish. JSON body `{ train, eval?, purpose: "asr" | "tts", sampleRate }` where `train` / `eval` are the
 * text of train.jsonl / eval.jsonl (audio paths already rewritten to `audio/<name>.wav`). Every row is validated
 * AGAIN here against the clips that were really stored; if the dataset is not usable it is deleted and this
 * answers 400 with the first problems. On success: `{ id, ref, kind: "speech", purpose, rows, evalRows,
 * totalSeconds, report }`; a `speech.json` manifest is stored next to the JSONL. Query: `destination`, `bucket`, `prefix`.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > 2 * VISION_JSONL_MAX_BYTES + 1024 * 1024) {
    return Response.json({ error: "train.jsonl / eval.jsonl are too large" }, { status: 413 });
  }
  let body: { train?: unknown; eval?: unknown; purpose?: unknown; sampleRate?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  if (typeof body.train !== "string" || body.train.trim() === "") return Response.json({ error: "`train` (the text of train.jsonl) is required" }, { status: 400 });
  if (typeof body.purpose !== "string") return Response.json({ error: "`purpose` is required" }, { status: 400 });
  if (typeof body.sampleRate !== "number") return Response.json({ error: "`sampleRate` is required" }, { status: 400 });
  try {
    const dest = speechDestinationFrom((k) => req.nextUrl.searchParams.get(k));
    return Response.json(
      await completeSpeechDataset({
        id,
        destination: dest,
        train: body.train,
        eval: typeof body.eval === "string" && body.eval.trim() ? body.eval : undefined,
        purpose: body.purpose,
        sampleRate: body.sampleRate,
      })
    );
  } catch (err) {
    return speechErrorResponse(err);
  }
}

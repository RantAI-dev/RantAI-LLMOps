import type { NextRequest } from "next/server";

import { DEMO_MODE } from "@/lib/demo";
import { previewTlDataset } from "@/lib/finetune";
import { previewSpeechDataset } from "@/lib/speech-dataset";
import { previewVisionDataset } from "@/lib/vision-dataset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Real rows of a dataset on disk in Transformer Lab (`/data/preview`). Powers
 * the Dataset detail drawer's Preview tab. Degrades to empty (never 500s) so the
 * UI can fall back to its mock sample for datasets TL doesn't have.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return Response.json({ error: "`id` is required" }, { status: 400 });
  const limitParam = Number(req.nextUrl.searchParams.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 25;
  if (DEMO_MODE) {
    // The two audio datasets of the demo have no files behind them: show their text rows with the audio paths.
    const { demoSpeechPreview } = await import("@/lib/demo/speech");
    const speech = demoSpeechPreview(id);
    if (speech) return Response.json(speech);
  }
  try {
    // An image dataset (train.jsonl + images/) is read here: TL's loader cannot take rows whose content is
    // sometimes a string and sometimes a list of parts. Rows come back with relative image paths
    // (`vision: true`); the detail view shows them through /api/datasets/vision/<id>/image.
    const vision = await previewVisionDataset(id, Math.min(limit, 25)).catch(() => null);
    if (vision) return Response.json(vision);
    // A speech dataset (train.jsonl + speech.json + audio/) is read here too: rows come back with relative audio
    // paths (`speech: true`); the detail view plays them through /api/datasets/speech/<id>/audio.
    const speech = await previewSpeechDataset(id, req.nextUrl.searchParams.has("limit") ? Math.min(limit, 50) : 50).catch(() => null);
    if (speech) return Response.json(speech);
    // Image cells of other datasets (HF image columns) arrive as `data:image/...;base64,` strings and are kept as they are.
    const preview = await previewTlDataset(id, limit);
    return Response.json(preview);
  } catch {
    return Response.json({ columns: [], rows: [] });
  }
}

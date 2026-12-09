import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { listSpeechModels, speechEngine, type SpeechKind } from "@/lib/speech-engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function describe(kind: SpeechKind) {
  const { configured } = speechEngine(kind);
  const list = await listSpeechModels(kind);
  return { configured, available: list.available, models: list.models, ...(list.error && configured ? { error: list.error } : {}) };
}

/** GET -> what the Playground needs to offer speech: for each engine, whether it is configured, answering, and which models it serves. */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  const [asr, tts] = await Promise.all([describe("asr"), describe("tts")]);
  return Response.json({ asr, tts });
}

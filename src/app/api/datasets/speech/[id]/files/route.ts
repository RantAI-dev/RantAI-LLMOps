import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import {
  SPEECH_BATCH_ENVELOPE_BYTES,
  SPEECH_BATCH_MAX_BYTES,
  speechDestinationFrom,
  speechErrorResponse,
  uploadSpeechClips,
  type SpeechClip,
} from "@/lib/speech-dataset";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const tooLarge = () => Response.json({ error: `One request carries at most ${SPEECH_BATCH_MAX_BYTES / 1024 / 1024} MB of audio` }, { status: 413 });

/**
 * Step 2: a batch of clips (at most 20 MB per request). Multipart form with repeated pairs, in this order:
 * `relpath` (e.g. `audio/0001.wav`, always under `audio/`, always `.wav`, no `..`) then `file` (the bytes).
 * Each file is checked for its path and for what its bytes really are (WAV PCM16, mono, 16 or 24 kHz, 0.3 to
 * 30 s) before any is stored. Query: `destination`, `bucket`, `prefix` as given to `init`.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > SPEECH_BATCH_MAX_BYTES + SPEECH_BATCH_ENVELOPE_BYTES) return tooLarge();

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Body must be multipart/form-data" }, { status: 400 });
  }
  const relpaths = form.getAll("relpath");
  const files = form.getAll("file");
  if (relpaths.length === 0 || relpaths.length !== files.length) {
    return Response.json({ error: "Send one `relpath` for every `file`" }, { status: 400 });
  }
  let total = 0;
  const clips: SpeechClip[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const rel = relpaths[i];
    if (!(f instanceof File) || typeof rel !== "string") return Response.json({ error: "Each `relpath` must be text and each `file` a file" }, { status: 400 });
    total += f.size;
    if (total > SPEECH_BATCH_MAX_BYTES) return tooLarge();
    clips.push({ relpath: rel, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  try {
    const dest = speechDestinationFrom((k) => req.nextUrl.searchParams.get(k));
    return Response.json(await uploadSpeechClips({ id, destination: dest, clips }));
  } catch (err) {
    return speechErrorResponse(err);
  }
}

/**
 * The browser half of a speech-dataset upload (the server half is src/lib/speech-dataset.ts):
 * `init` -> WAV clips in batches (`files`) -> `complete` (train.jsonl, eval.jsonl; the server validates every row
 * again against what it stored). Cancelling, or any failure after `init`, calls `DELETE` so nothing half-uploaded
 * stays behind. Clips are produced one batch at a time (decoded from the ZIP only when their turn comes), so a
 * large dataset never sits in memory twice.
 */
import { SPEECH_PURPOSE_RATE, type SpeechPurpose } from "@/lib/speech-schema";
import { VISION_BATCH_MAX_BYTES, planBatches } from "@/lib/vision-limits";
import type { VisionDestination } from "@/modules/datasets/lib/vision-upload";

export type SpeechUploadInput = {
  name: string;
  purpose: SpeechPurpose;
  destination: VisionDestination;
  /** The clips to upload and their size once normalised (known from the review pass). */
  clips: Array<{ relpath: string; bytes: number }>;
  /** Produce the bytes of some of those clips. Called once per batch (and again for a retried batch). */
  renderClips: (relpaths: string[]) => Promise<Array<{ relpath: string; bytes: Uint8Array }>>;
  trainText: string;
  evalText?: string | null;
  signal?: AbortSignal;
  onProgress?: (p: { phase: "init" | "audio" | "finishing"; done: number; total: number; pct: number }) => void;
  fetchImpl?: typeof fetch;
  /** Retries of one batch after a network error or a 5xx. */
  retries?: number;
};

export type SpeechUploadResult = {
  id: string;
  ref: string;
  rows?: number;
  evalRows?: number;
  totalSeconds?: number;
};

export class SpeechClientError extends Error {
  constructor(
    message: string,
    public readonly cancelled = false
  ) {
    super(message);
  }
}

const query = (d: VisionDestination): string =>
  d.kind === "s3" ? `?destination=s3&bucket=${encodeURIComponent(d.bucket)}&prefix=${encodeURIComponent(d.prefix)}` : "";

/** Batches of at most this many bytes of audio (the server allows 20 MB per request). */
const BATCH_BYTES = VISION_BATCH_MAX_BYTES - 2 * 1024 * 1024;

async function readError(res: Response, what: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error || `${what} failed (${res.status})`;
}

export async function uploadSpeechDataset(input: SpeechUploadInput): Promise<SpeechUploadResult> {
  const f = input.fetchImpl ?? fetch;
  const { signal } = input;
  const total = input.clips.reduce((n, c) => n + c.bytes, 0);
  const report = (phase: "init" | "audio" | "finishing", done: number) =>
    input.onProgress?.({ phase, done, total, pct: phase === "finishing" ? 100 : total > 0 ? Math.min(99, Math.round((done / total) * 100)) : 0 });
  const cancelled = () => new SpeechClientError("Upload cancelled. What was stored so far has been removed.", true);
  const check = () => {
    if (signal?.aborted) throw cancelled();
  };

  check();
  report("init", 0);
  const initRes = await f("/api/datasets/speech/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      purpose: input.purpose,
      destination: input.destination.kind,
      ...(input.destination.kind === "s3" ? { bucket: input.destination.bucket, prefix: input.destination.prefix } : {}),
    }),
    signal,
  }).catch((err) => {
    if (signal?.aborted) throw cancelled();
    throw err;
  });
  if (!initRes.ok) throw new SpeechClientError(await readError(initRes, "Starting the upload"));
  const { id, ref } = (await initRes.json()) as { id: string; ref: string };
  const q = query(input.destination);
  const base = `/api/datasets/speech/${encodeURIComponent(id)}`;

  const cleanup = () => f(`${base}${q}`, { method: "DELETE" }).catch(() => undefined);
  try {
    let done = 0;
    report("audio", 0);
    for (const batch of planBatches(input.clips.map((c) => ({ ...c, size: c.bytes })), BATCH_BYTES)) {
      check();
      const rendered = await input.renderClips(batch.map((b) => b.relpath));
      const bytes = new Map(rendered.map((r) => [r.relpath, r.bytes]));
      let attempt = 0;
      for (;;) {
        // The form is rebuilt for every attempt: a used body cannot be sent again.
        const form = new FormData();
        for (const c of batch) {
          const data = bytes.get(c.relpath);
          if (!data) throw new SpeechClientError(`${c.relpath} could not be read from the ZIP`);
          form.append("relpath", c.relpath);
          form.append("file", new Blob([data as BlobPart], { type: "audio/wav" }), c.relpath.split("/").pop() ?? "clip.wav");
        }
        let res: Response | null = null;
        try {
          res = await f(`${base}/files${q}`, { method: "POST", body: form, signal });
        } catch (err) {
          if (signal?.aborted) throw cancelled();
          if (attempt >= (input.retries ?? 2)) throw new SpeechClientError(err instanceof Error ? err.message : "Network error while uploading");
        }
        if (res?.ok) break;
        if (res && res.status < 500) throw new SpeechClientError(await readError(res, "Uploading audio"));
        if (attempt >= (input.retries ?? 2)) throw new SpeechClientError(res ? await readError(res, "Uploading audio") : "Network error while uploading");
        attempt += 1;
      }
      done += batch.reduce((n, b) => n + b.bytes, 0);
      report("audio", done);
    }

    check();
    report("finishing", total);
    const res = await f(`${base}/complete${q}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        train: input.trainText,
        ...(input.evalText && input.evalText.trim() ? { eval: input.evalText } : {}),
        purpose: input.purpose,
        sampleRate: SPEECH_PURPOSE_RATE[input.purpose],
      }),
      signal,
    }).catch((err) => {
      if (signal?.aborted) throw cancelled();
      throw err;
    });
    if (!res.ok) {
      // The server already deleted a dataset it refused; the DELETE below is then a harmless 404.
      throw new SpeechClientError(await readError(res, "Finishing the upload"));
    }
    const body = (await res.json()) as SpeechUploadResult;
    return { ...body, id: body.id ?? id, ref: body.ref ?? ref };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

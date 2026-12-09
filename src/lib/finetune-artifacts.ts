/**
 * Audio samples a text-to-speech fine-tune saves (`sample_<label>_before_training.wav` and `..._after_training.wav`),
 * read from Transformer Lab's job artifacts. Only those two names are ever listed or served: the artifact folder
 * also holds checkpoints and logs, none of which belong in a browser.
 */
import { logServerError } from "@/lib/log";
import { resolveJobExperiment } from "@/lib/tasks-server";
import { tlFetch } from "@/lib/tl-fetch";
import { assertJobId } from "@/lib/validate";

/** The only artifact names served: `sample_<letters>_before_training.wav` or `..._after_training.wav`. */
export const TTS_SAMPLE_NAME = /^sample_[a-z]+_(before|after)_training\.wav$/;

export type TtsSample = { name: string; stage: "before" | "after" };

/** The sample WAVs of a job, before first. Empty when the job saved none or Transformer Lab cannot be reached. */
export async function fetchJobSamples(jobId: string): Promise<TtsSample[]> {
  assertJobId(jobId);
  try {
    const experiment = await resolveJobExperiment(jobId);
    const res = await tlFetch(`/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(jobId)}/artifacts?experimentId=${encodeURIComponent(experiment)}`);
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { artifacts?: { filename?: unknown; is_directory?: unknown }[] } | null;
    const list = Array.isArray(data?.artifacts) ? data.artifacts : [];
    const samples: TtsSample[] = [];
    for (const a of list) {
      if (typeof a.filename !== "string" || a.is_directory === true) continue;
      const m = TTS_SAMPLE_NAME.exec(a.filename);
      if (m) samples.push({ name: a.filename, stage: m[1] as "before" | "after" });
    }
    return samples.sort((a, b) => (a.stage === b.stage ? a.name.localeCompare(b.name) : a.stage === "before" ? -1 : 1));
  } catch (err) {
    logServerError("fetchJobSamples", err);
    return [];
  }
}

/** One sample WAV as a streamed response, or null when the job does not have it. The caller has checked the name. */
export async function openJobSample(jobId: string, name: string): Promise<Response | null> {
  assertJobId(jobId);
  if (!TTS_SAMPLE_NAME.test(name)) throw new Error(`Invalid sample name: ${JSON.stringify(name)}`);
  const experiment = await resolveJobExperiment(jobId);
  const res = await tlFetch(
    `/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(jobId)}/artifact/${encodeURIComponent(name)}?experimentId=${encodeURIComponent(experiment)}&task=view`,
    { timeoutMs: 60_000 }
  );
  if (!res.ok || !res.body) return null;
  const headers: Record<string, string> = { "Content-Type": "audio/wav", "Cache-Control": "private, max-age=60" };
  const length = res.headers.get("content-length");
  if (length) headers["Content-Length"] = length;
  return new Response(res.body, { headers });
}

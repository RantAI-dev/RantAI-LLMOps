/**
 * Pure helpers for "Run on CPU (Peregrine)" on a finished fine-tune: which deploy belongs to which job,
 * and a size estimate shown before the export starts.
 */

/** GGUF types offered, in plain words. Bytes per parameter measured on Qwen exports (weights + metadata). */
export const PEREGRINE_QUALITIES = [
  { value: "q4_k_m", label: "Balanced (recommended)", hint: "Smallest and fastest; quality close to the original.", bytesPerParam: 0.6 },
  { value: "q5_k_m", label: "Higher quality", hint: "A little larger and slower.", bytesPerParam: 0.71 },
  { value: "q8_0", label: "Best quality", hint: "Nearly the original; about twice the size of Balanced.", bytesPerParam: 1.07 },
] as const;
export type PeregrineQuality = (typeof PEREGRINE_QUALITIES)[number]["value"];

/** The 8-character job id suffix every export tag ends with (see fineTuneTag in src/lib/finetune.ts). */
export function jobShortId(jobId: string): string {
  return (jobId.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/-/g, "") || "0").slice(0, 8);
}

/** Whether an export tag / served alias (rantai-<name>-<id8>) belongs to this job. */
export function isTagForJob(tag: string | null | undefined, jobId: string): boolean {
  return Boolean(tag && tag.startsWith("rantai-") && tag.endsWith(`-${jobShortId(jobId)}`));
}

/** Billions of parameters read from a model id such as "unsloth/Qwen2.5-0.5B-Instruct" (null when absent). */
export function paramsFromModelId(model: string | null | undefined): number | null {
  const m = /(?:^|[^0-9.])(\d+(?:\.\d+)?)\s*([bm])(?![a-z])/i.exec((model ?? "").split("/").pop() ?? "");
  if (!m) return null;
  const n = Number(m[1]) / (m[2].toLowerCase() === "m" ? 1000 : 1);
  return n > 0 && n < 1000 ? n : null;
}

/** Rough GGUF file size for a base model at a quality, or null when the size of the model is unknown. */
export function estimateGgufBytes(model: string | null | undefined, quality: PeregrineQuality): number | null {
  const b = paramsFromModelId(model);
  const q = PEREGRINE_QUALITIES.find((x) => x.value === quality);
  return b === null || !q ? null : Math.round(b * 1e9 * q.bytesPerParam);
}

/** "~1.1 GB" / "~400 MB". */
export function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `~${(bytes / 1e9).toFixed(1)} GB` : `~${Math.max(10, Math.round(bytes / 1e7) * 10)} MB`;
}

/**
 * How long the first export usually takes: ~1 minute for a 0.5B model on the GB10 (merge + convert +
 * quantize), growing about linearly with size. Null when the size is unknown.
 */
export function exportMinutes(model: string | null | undefined): string | null {
  const b = paramsFromModelId(model);
  if (b === null) return null;
  if (b <= 1) return "about 1–2 minutes";
  if (b <= 4) return "about 3–8 minutes";
  return "10 minutes or more";
}

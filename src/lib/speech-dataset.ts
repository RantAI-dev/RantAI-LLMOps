/**
 * Server side of speech-dataset uploads (`/api/datasets/speech/*`): audio clips with their transcripts, for
 * speech recognition (16 kHz) or text to speech (24 kHz).
 *
 * Same three steps and same storage as the image datasets (see `vision-dataset.ts`, whose destination checks and
 * Transformer Lab upload helpers are reused as they are): `init` creates the empty dataset, `files` receives the
 * clips in batches, `complete` receives train.jsonl / eval.jsonl, validates every row AGAIN against what was
 * really stored, writes the JSONL plus a `speech.json` manifest, and only then is the dataset kept. A dataset
 * that fails is deleted.
 *
 * What the server accepts is narrow on purpose: the BROWSER already decoded every clip (see
 * `src/lib/audio-browser.ts`), so each file here must be WAV PCM16, mono, 16000 or 24000 Hz, between 0.3 and
 * 30 seconds, at most 10 MB. `parseWav` is the check; the file name is never trusted.
 *
 * Layout: `<id>/{train.jsonl, eval.jsonl, speech.json, audio/**.wav}` in the workspace, the same under
 * `s3://bucket/<prefix>/<id>/`. Upload progress is held in memory (one Next process), like the image datasets.
 */
import { assertAllowedBucket, deleteObject, listObjects, putObject, s3Configured } from "@/lib/s3";
import { tlFetch } from "@/lib/tl-fetch";
import { deleteDataset, fetchLocalDatasets, slugifyDatasetName, type DatasetDestination, type IngestResult } from "@/lib/finetune";
import { SPEECH_MAX_CLIP_SEC, SPEECH_MIN_CLIP_SEC, SPEECH_PURPOSE_RATE, MIN_SPEECH_EVAL_ROWS, audioRelpathProblem, isSpeechPurpose, speechDatasetProblem, validSpeechLines, validateSpeechJsonl, type SpeechManifest, type SpeechPurpose, type SpeechReport } from "@/lib/speech-schema";
import { VISION_JSONL_MAX_BYTES, visionLimits } from "@/lib/vision-limits";
import {
  PREVIEW_READ_BYTES,
  VisionUploadError,
  isSafeDatasetId,
  listWorkspaceFiles,
  readHead,
  s3Base,
  tlUploadFile,
  tlUploadText,
  visionRef,
} from "@/lib/vision-dataset";
import { parseWav, sniffAudioMime, WavError } from "@/lib/wav";

export class SpeechUploadError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409 | 413 | 502 = 400
  ) {
    super(message);
  }
}

/** One clip may be at most this large (30 s of 24 kHz PCM16 is 1.4 MB, so this is generous). */
export const SPEECH_CLIP_MAX_BYTES = 10 * 1024 * 1024;
/** One `files` request carries at most this much (below the proxy body limit in next.config.ts). */
export const SPEECH_BATCH_MAX_BYTES = 20 * 1024 * 1024;
export const SPEECH_BATCH_ENVELOPE_BYTES = 1024 * 1024;

const dsLimit = () => visionLimits(process.env).maxDatasetBytes;

/** Errors of the shared vision helpers (destination checks, Transformer Lab calls) become speech errors. */
function asSpeechError(err: unknown, fallback: string): SpeechUploadError {
  if (err instanceof SpeechUploadError) return err;
  if (err instanceof VisionUploadError) return new SpeechUploadError(err.message, err.status);
  return new SpeechUploadError(err instanceof Error ? err.message : fallback, 502);
}

// ---------------------------------------------------------------------------------------------
// Destination (same rules as the image datasets)
// ---------------------------------------------------------------------------------------------

const NAME_PART = /^[A-Za-z0-9._-]+$/;

export function checkSpeechDestination(dest: DatasetDestination): DatasetDestination {
  if (dest.kind === "workspace") return dest;
  const bucket = dest.bucket.trim();
  if (!bucket || !NAME_PART.test(bucket)) throw new SpeechUploadError("A valid destination bucket is required");
  const prefix = (dest.prefix ?? "datasets").replace(/^\/+|\/+$/g, "");
  if (prefix && prefix.split("/").some((s) => !NAME_PART.test(s) || s === "." || s === "..")) {
    throw new SpeechUploadError("The S3 folder may only use letters, numbers, dot, dash and underscore");
  }
  if (!s3Configured()) throw new SpeechUploadError("S3 is not configured on this server");
  try {
    assertAllowedBucket(bucket);
  } catch (err) {
    throw new SpeechUploadError(err instanceof Error ? err.message : "That bucket is not allowed");
  }
  return { kind: "s3", bucket, prefix };
}

/** Read a destination from query / form values: `destination=s3&bucket=&prefix=`. */
export function speechDestinationFrom(get: (k: string) => string | null | undefined): DatasetDestination {
  if ((get("destination") ?? "workspace") === "s3") {
    return checkSpeechDestination({ kind: "s3", bucket: get("bucket") ?? "", prefix: get("prefix") ?? "datasets" });
  }
  return { kind: "workspace" };
}

// ---------------------------------------------------------------------------------------------
// Upload state (in memory)
// ---------------------------------------------------------------------------------------------

type UploadState = {
  id: string;
  dest: DatasetDestination;
  ref: string;
  purpose: SpeechPurpose | null;
  bytes: number;
  /** Stored clips: dataset path -> seconds and sample rate (what `complete` totals up). */
  clips: Map<string, { seconds: number; rate: number }>;
  startedAt: number;
};
const TTL_MS = 6 * 60 * 60 * 1000;
const g = globalThis as { __rantaiSpeechUploads?: Map<string, UploadState> };
const uploads = (g.__rantaiSpeechUploads ??= new Map<string, UploadState>());

function getState(id: string, dest: DatasetDestination): UploadState {
  const st = uploads.get(visionRef(id, dest));
  if (!st) throw new SpeechUploadError("This upload is not open (it expired or the server restarted). Start again.", 404);
  return st;
}

// ---------------------------------------------------------------------------------------------
// init / files / complete / abort
// ---------------------------------------------------------------------------------------------

export async function initSpeechDataset(input: { name: string; destination?: DatasetDestination; purpose?: SpeechPurpose }): Promise<{ id: string; ref: string }> {
  const id = slugifyDatasetName(input.name);
  if (!id) throw new SpeechUploadError("Dataset name is required (use letters/numbers)");
  const dest = checkSpeechDestination(input.destination ?? { kind: "workspace" });
  const ref = visionRef(id, dest);
  const now = Date.now();
  for (const [k, v] of uploads) if (now - v.startedAt > TTL_MS) uploads.delete(k);
  if (uploads.has(ref)) throw new SpeechUploadError(`Dataset "${id}" is already being uploaded. Cancel it or use another name.`, 409);
  try {
    if (dest.kind === "s3") {
      const existing = await listObjects(dest.bucket, s3Base(dest, id)).catch((err) => {
        throw new SpeechUploadError(err instanceof Error ? err.message : "Could not reach S3", 502);
      });
      if (existing.length > 0) throw new SpeechUploadError(`${ref} already has files. Use another name or delete them first.`, 409);
    } else {
      const local = await fetchLocalDatasets().catch((err) => {
        throw new SpeechUploadError(err instanceof Error ? err.message : "Could not reach Transformer Lab", 502);
      });
      if (local.some((d) => d.dataset_id === id)) throw new SpeechUploadError(`Dataset "${id}" already exists. Use another name or delete it first.`, 409);
      const created = await tlFetch(`/data/new?dataset_id=${encodeURIComponent(id)}`);
      const body = (await created.json().catch(() => ({}))) as { status?: string; message?: string };
      if (!created.ok || body.status === "error") throw new SpeechUploadError(body.message || `Could not create the dataset (${created.status})`, created.ok ? 409 : 502);
    }
  } catch (err) {
    throw asSpeechError(err, "Could not start the upload");
  }
  uploads.set(ref, { id, dest, ref, purpose: input.purpose ?? null, bytes: 0, clips: new Map(), startedAt: now });
  return { id, ref };
}

export type SpeechClip = { relpath: string; bytes: Uint8Array };

/** null when these bytes are a clip this server accepts for `rate` (any of the two rates when null); else why not. */
export function clipProblem(bytes: Uint8Array, rate: number | null): { problem: string } | { seconds: number; rate: number } {
  if (bytes.byteLength === 0) return { problem: "is empty" };
  if (bytes.byteLength > SPEECH_CLIP_MAX_BYTES) return { problem: `is larger than ${SPEECH_CLIP_MAX_BYTES / 1024 / 1024} MB` };
  if (sniffAudioMime(bytes) !== "audio/wav") return { problem: "is not a WAV file (the browser converts audio to WAV before uploading)" };
  let info;
  try {
    info = parseWav(bytes);
  } catch (err) {
    return { problem: err instanceof WavError ? err.message.toLowerCase() : "is not a readable WAV file" };
  }
  if (info.format !== "pcm16") return { problem: "must be 16-bit PCM" };
  if (info.channels !== 1) return { problem: `must be mono (it has ${info.channels} channels)` };
  const allowed = rate === null ? Object.values(SPEECH_PURPOSE_RATE) : [rate];
  if (!(allowed as number[]).includes(info.sampleRate)) {
    return { problem: `must be ${allowed.map((r) => `${r / 1000} kHz`).join(" or ")} (it is ${info.sampleRate} Hz)` };
  }
  if (info.durationSec < SPEECH_MIN_CLIP_SEC) return { problem: `is shorter than ${SPEECH_MIN_CLIP_SEC} s` };
  if (info.durationSec > SPEECH_MAX_CLIP_SEC) return { problem: `is longer than ${SPEECH_MAX_CLIP_SEC} s` };
  return { seconds: info.durationSec, rate: info.sampleRate };
}

/** Store a batch of clips. Every one is checked (path, WAV header, rate, length) before any is written. */
export async function uploadSpeechClips(input: { id: string; destination?: DatasetDestination; clips: SpeechClip[] }): Promise<{ stored: number; bytes: number }> {
  const dest = checkSpeechDestination(input.destination ?? { kind: "workspace" });
  const st = getState(input.id, dest);
  if (input.clips.length === 0) throw new SpeechUploadError("No audio in this request");
  let batchBytes = 0;
  const seen = new Set<string>();
  const checked: Array<{ clip: SpeechClip; seconds: number; rate: number }> = [];
  const wantRate = st.purpose ? SPEECH_PURPOSE_RATE[st.purpose] : null;
  for (const clip of input.clips) {
    const bad = audioRelpathProblem(clip.relpath, true);
    if (bad) throw new SpeechUploadError(`${clip.relpath || "(no path)"}: ${bad}`);
    if (seen.has(clip.relpath)) throw new SpeechUploadError(`${clip.relpath} is sent twice in one request`);
    seen.add(clip.relpath);
    const r = clipProblem(clip.bytes, wantRate);
    if ("problem" in r) throw new SpeechUploadError(`${clip.relpath} ${r.problem}`, clip.bytes.byteLength > SPEECH_CLIP_MAX_BYTES ? 413 : 400);
    checked.push({ clip, seconds: r.seconds, rate: r.rate });
    batchBytes += clip.bytes.byteLength;
  }
  if (st.bytes + batchBytes > dsLimit()) throw new SpeechUploadError(`The dataset would be larger than ${Math.round(dsLimit() / 1024 / 1024)} MB`, 413);
  for (const { clip, seconds, rate } of checked) {
    // Cancelled while this batch was in flight: stop, instead of writing into a dataset that was just deleted.
    if (uploads.get(st.ref) !== st) throw new SpeechUploadError("This upload was cancelled", 404);
    try {
      if (dest.kind === "s3") await putObject(dest.bucket, `${s3Base(dest, st.id)}${clip.relpath}`, clip.bytes, "audio/wav");
      else await tlUploadFile(st.id, clip.relpath, clip.bytes);
    } catch (err) {
      const e = asSpeechError(err, "upload failed");
      throw new SpeechUploadError(`${clip.relpath}: ${e.message}`, e.status);
    }
    st.bytes += clip.bytes.byteLength;
    st.clips.set(clip.relpath, { seconds, rate });
  }
  return { stored: checked.length, bytes: batchBytes };
}

/** The audio paths stored for this upload (relative to the dataset root, e.g. `audio/a.wav`). */
async function storedAudio(st: UploadState): Promise<Set<string>> {
  if (st.dest.kind === "s3") {
    const base = s3Base(st.dest, st.id);
    const objs = await listObjects(st.dest.bucket, base);
    return new Set(objs.map((o) => o.key.slice(base.length)).filter((k) => k.startsWith("audio/")));
  }
  const files = await listWorkspaceFiles(st.id);
  if (files === null) throw new SpeechUploadError("The dataset disappeared from Transformer Lab", 502);
  return new Set(files.map((f) => f.relpath).filter((k) => k.startsWith("audio/")));
}

/** Remove everything an upload stored (and forget it). Never throws: it runs on failure paths. */
async function destroy(st: UploadState): Promise<void> {
  uploads.delete(st.ref);
  try {
    if (st.dest.kind === "s3") {
      const { bucket } = st.dest;
      const objs = await listObjects(bucket, s3Base(st.dest, st.id));
      for (let i = 0; i < objs.length; i += 8) await Promise.all(objs.slice(i, i + 8).map((o) => deleteObject(bucket, o.key)));
    } else {
      await deleteDataset(st.id);
    }
  } catch {
    /* best effort: the caller is already reporting the real problem */
  }
}

/** Cancel an upload that has not completed (the dialog's Cancel). */
export async function abortSpeechDataset(input: { id: string; destination?: DatasetDestination }): Promise<void> {
  const dest = checkSpeechDestination(input.destination ?? { kind: "workspace" });
  await destroy(getState(input.id, dest));
}

export type SpeechResult = Omit<IngestResult, "kind" | "report" | "eval"> & {
  kind: "speech";
  purpose: SpeechPurpose;
  sampleRate: number;
  rows: number;
  evalRows: number;
  totalSeconds: number;
  report: SpeechReport;
  eval?: SpeechReport;
};

/**
 * Finish an upload: validate train.jsonl (and eval.jsonl) against the clips that were REALLY stored, keep the
 * valid rows, write the files and the `speech.json` manifest. Any failure deletes the dataset and throws.
 */
export async function completeSpeechDataset(input: {
  id: string;
  destination?: DatasetDestination;
  train: string;
  eval?: string;
  purpose: string;
  sampleRate: number;
}): Promise<SpeechResult> {
  const dest = checkSpeechDestination(input.destination ?? { kind: "workspace" });
  const st = getState(input.id, dest);
  try {
    if (!isSpeechPurpose(input.purpose)) throw new SpeechUploadError('purpose must be "asr" or "tts"');
    const purpose = input.purpose;
    const rate = SPEECH_PURPOSE_RATE[purpose];
    if (input.sampleRate !== rate) throw new SpeechUploadError(`A ${purpose === "asr" ? "speech recognition" : "text-to-speech"} dataset is ${rate / 1000} kHz`);
    if (Buffer.byteLength(input.train, "utf8") > VISION_JSONL_MAX_BYTES || (input.eval && Buffer.byteLength(input.eval, "utf8") > VISION_JSONL_MAX_BYTES)) {
      throw new SpeechUploadError(`train.jsonl and eval.jsonl may be at most ${VISION_JSONL_MAX_BYTES / 1024 / 1024} MB each`, 413);
    }
    const stored = await storedAudio(st);
    const wrongRate = [...st.clips].filter(([p, c]) => stored.has(p) && c.rate !== rate);
    if (wrongRate.length > 0) throw new SpeechUploadError(`${wrongRate.length} clip${wrongRate.length === 1 ? " is" : "s are"} not ${rate / 1000} kHz (first: ${wrongRate[0]![0]})`);
    const opts = { normalized: true, audioExists: (p: string) => stored.has(p) };
    const trainReport = validateSpeechJsonl(input.train, opts);
    const missing = (r: SpeechReport, label: string) =>
      r.missing.length > 0 ? `${r.missing.length} audio file${r.missing.length === 1 ? "" : "s"} used by ${label} ${r.missing.length === 1 ? "is" : "are"} not in the dataset: ${r.missing.slice(0, 3).join(", ")}` : null;
    const trainProblem = missing(trainReport, "train.jsonl") ?? speechDatasetProblem(trainReport, "train.jsonl");
    if (trainProblem) throw new SpeechUploadError(trainProblem);
    let evalReport: SpeechReport | undefined;
    if (input.eval && input.eval.trim()) {
      evalReport = validateSpeechJsonl(input.eval, opts);
      const evalProblem = missing(evalReport, "eval.jsonl") ?? speechDatasetProblem(evalReport, "eval.jsonl", MIN_SPEECH_EVAL_ROWS);
      if (evalProblem) throw new SpeechUploadError(evalProblem);
    }
    const trainJsonl = validSpeechLines(input.train, opts) + "\n";
    const evalJsonl = evalReport ? validSpeechLines(input.eval!, opts) + "\n" : undefined;
    const used = new Set([...trainReport.referenced, ...(evalReport?.referenced ?? [])]);
    let totalSeconds = 0;
    for (const p of used) totalSeconds += st.clips.get(p)?.seconds ?? 0;
    const manifest: SpeechManifest = {
      kind: "speech",
      purpose,
      sampleRate: rate,
      rows: trainReport.valid,
      evalRows: evalReport?.valid ?? 0,
      totalSeconds: Math.round(totalSeconds * 10) / 10,
      createdAt: Date.now(),
    };
    const manifestText = JSON.stringify(manifest) + "\n";
    if (dest.kind === "s3") {
      const base = s3Base(dest, st.id);
      await putObject(dest.bucket, `${base}train.jsonl`, trainJsonl);
      if (evalJsonl) await putObject(dest.bucket, `${base}eval.jsonl`, evalJsonl);
      await putObject(dest.bucket, `${base}speech.json`, manifestText, "application/json");
    } else {
      await tlUploadText(st.id, "train.jsonl", trainJsonl);
      if (evalJsonl) await tlUploadText(st.id, "eval.jsonl", evalJsonl);
      await tlUploadText(st.id, "speech.json", manifestText);
    }
    uploads.delete(st.ref);
    return {
      id: st.id,
      ref: st.ref,
      kind: "speech",
      purpose,
      sampleRate: rate,
      rows: manifest.rows,
      evalRows: manifest.evalRows,
      totalSeconds: manifest.totalSeconds,
      report: trainReport,
      ...(evalReport ? { eval: evalReport } : {}),
    };
  } catch (err) {
    await destroy(st);
    throw asSpeechError(err, "Could not finish the upload");
  }
}

// ---------------------------------------------------------------------------------------------
// Reading a stored speech dataset (workspace only): the manifest, preview rows and the audio itself
// ---------------------------------------------------------------------------------------------

/** The `speech.json` of a workspace dataset, or null when it has none (it is not a speech dataset). */
export async function readSpeechManifest(id: string): Promise<SpeechManifest | null> {
  if (!isSafeDatasetId(id)) return null;
  const files = await listWorkspaceFiles(id).catch(() => null);
  if (!files || !files.some((f) => f.relpath === "speech.json")) return null;
  const res = await tlFetch(`/data/file?dataset_id=${encodeURIComponent(id)}&relpath=speech.json`);
  if (!res.ok) return null;
  try {
    const m = JSON.parse(await res.text()) as Partial<SpeechManifest>;
    return m && m.kind === "speech" && isSpeechPurpose(m.purpose) ? (m as SpeechManifest) : null;
  } catch {
    return null;
  }
}

export type SpeechPreview = { speech: true; columns: string[]; rows: Array<Record<string, string>>; rowsInPreview: number; purpose: SpeechPurpose; sampleRate: number };

const cell = (s: string, max = 400) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** The first rows of train.jsonl as `{audio, text, speaker?}` cells (audio is a dataset path). Null when it is not a speech dataset. */
export async function previewSpeechDataset(id: string, limit = 50): Promise<SpeechPreview | null> {
  const manifest = await readSpeechManifest(id);
  if (!manifest) return null;
  const res = await tlFetch(`/data/file?dataset_id=${encodeURIComponent(id)}&relpath=train.jsonl`);
  if (!res.ok) throw new SpeechUploadError(`Reading train.jsonl failed (${res.status})`, 502);
  const { text, truncated } = await readHead(res, PREVIEW_READ_BYTES);
  const lines = text.split(/\r?\n/);
  if (truncated || lines[lines.length - 1] === "") lines.pop();
  const rows: Array<Record<string, string>> = [];
  for (const line of lines) {
    if (rows.length >= limit) break;
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as { audio?: unknown; text?: unknown; speaker?: unknown };
      if (typeof r.audio !== "string" || typeof r.text !== "string") continue;
      rows.push({ audio: r.audio, text: cell(r.text), ...(typeof r.speaker === "string" ? { speaker: r.speaker } : {}) });
    } catch {
      /* skip a line that is not JSON */
    }
  }
  const columns = rows.some((r) => r.speaker) ? ["audio", "text", "speaker"] : ["audio", "text"];
  return { speech: true, columns, rows, rowsInPreview: rows.length, purpose: manifest.purpose, sampleRate: manifest.sampleRate };
}

/** One stored clip of a workspace dataset, for the player. Null when it does not exist or is not a WAV. */
export async function readSpeechAudio(id: string, path: string): Promise<Uint8Array | null> {
  if (!isSafeDatasetId(id) || audioRelpathProblem(path, true)) return null;
  const res = await tlFetch(`/data/file?dataset_id=${encodeURIComponent(id)}&relpath=${encodeURIComponent(path)}`);
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  // Served as what its bytes are: anything that is not a WAV is not audio to play.
  if (bytes.byteLength > SPEECH_CLIP_MAX_BYTES || sniffAudioMime(bytes) !== "audio/wav") return null;
  return bytes;
}

/** The JSON error response of the speech routes. */
export function speechErrorResponse(err: unknown): Response {
  const e = asSpeechError(err, "Upload failed");
  return Response.json({ error: e.message }, { status: e.status });
}

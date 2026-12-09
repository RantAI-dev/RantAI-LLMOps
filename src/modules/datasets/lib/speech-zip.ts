/**
 * Opening a speech-dataset ZIP in the browser and turning it into what the server accepts: every clip decoded
 * and re-encoded as WAV PCM16 mono at the rate of the dataset's purpose (16 kHz speech recognition, 24 kHz text
 * to speech), every row checked, the paths rewritten to `audio/<stem>.wav`.
 *
 * The ZIP is `train.jsonl` (required), `eval.jsonl` and/or `test.jsonl` (optional), and `audio/**`. A ZIP made by
 * zipping a folder has one wrapper directory, which is stripped (same rule as `vision-zip.ts`).
 *
 * Clips are processed one at a time so memory stays at about one clip above the ZIP itself. A clip that cannot
 * be used (cannot be decoded, shorter than 0.3 s, longer than 30 s) turns its row into a reported problem; the
 * ZIP is blocked when more than 2 % of the rows are unusable, the rule the trainer applies too.
 */
import { normalizeClip } from "@/lib/audio-browser";
import {
  MIN_SPEECH_EVAL_ROWS,
  MIN_SPEECH_ROWS,
  SPEECH_MAX_CLIP_SEC,
  SPEECH_MAX_INVALID_FRACTION,
  SPEECH_MIN_CLIP_SEC,
  SPEECH_PURPOSE_RATE,
  normalizeAudioPath,
  validateSpeechRow,
  type SpeechPurpose,
} from "@/lib/speech-schema";
import { extractZip, listZip, type ZipListingEntry } from "@/modules/datasets/lib/vision-zip";

const isJunk = (name: string) => name.endsWith("/") || name.startsWith("__MACOSX/") || /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(name);

export type SpeechZipLayout = {
  /** Folder stripped from every name ("" when the JSONL files are at the top). */
  prefix: string;
  train: ZipListingEntry | null;
  eval: ZipListingEntry | null;
  test: ZipListingEntry | null;
  /** Everything under `audio/`, by dataset path (`audio/a.mp3`). */
  audio: Map<string, { zipName: string; size: number }>;
  ignored: number;
};

/** Work out the dataset layout from a ZIP listing (pure). */
export function speechZipLayout(listing: ZipListingEntry[]): SpeechZipLayout {
  const files = listing.filter((e) => !isJunk(e.name));
  const names = new Set(files.map((f) => f.name));
  let prefix = "";
  if (!["train.jsonl", "test.jsonl", "eval.jsonl"].some((n) => names.has(n))) {
    const wrappers = new Set(files.map((f) => /^([^/]+\/)(?:train|test|eval)\.jsonl$/.exec(f.name)?.[1]).filter((p): p is string => !!p));
    if (wrappers.size === 1) prefix = [...wrappers][0]!;
  }
  const out: SpeechZipLayout = { prefix, train: null, eval: null, test: null, audio: new Map(), ignored: 0 };
  for (const f of files) {
    if (!f.name.startsWith(prefix)) {
      out.ignored += 1;
      continue;
    }
    const rel = f.name.slice(prefix.length);
    if (rel === "train.jsonl") out.train = f;
    else if (rel === "eval.jsonl") out.eval = f;
    else if (rel === "test.jsonl") out.test = f;
    else if (rel.startsWith("audio/")) out.audio.set(rel, { zipName: f.name, size: f.size });
    else out.ignored += 1;
  }
  return out;
}

export type SpeechProblem = { file: "train.jsonl" | "eval.jsonl" | "test.jsonl"; line: number; audio?: string; why: string };

/** One clip that will be uploaded: where it is in the ZIP, where it goes, how big and how long it is once normalised. */
export type SpeechClipPlan = { src: string; relpath: string; bytes: number; durationSec: number };

export type SpeechSampleRow = { audio: string; text: string; speaker?: string; durationSec: number };

export type SpeechZipResult = {
  /** The normalised clips (empty with `keepFiles: false`; use `renderSpeechClips` to produce them later). */
  files: { relpath: string; bytes: Uint8Array }[];
  /** Valid rows with their audio path rewritten, as JSONL text. */
  trainJsonl: string;
  evalJsonl?: string;
  /** Which file `trainJsonl` came from (`test.jsonl` when the ZIP is a test set with no train.jsonl). */
  source: "train.jsonl" | "test.jsonl";
  clips: SpeechClipPlan[];
  sample: SpeechSampleRow[];
  report: {
    rows: number;
    okRows: number;
    trainRows: number;
    evalRows: number;
    totalSeconds: number;
    sampleRate: number;
    problems: SpeechProblem[];
    blocked: boolean;
    blockReason?: string;
  };
};

const MAX_PROBLEMS = 200;

type RowOut = { row: Record<string, unknown>; clip: SpeechClipPlan };

function stemOf(path: string): string {
  const base = path.split("/").pop() ?? path;
  const stem = base.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_");
  return stem || "clip";
}

/**
 * Normalise a speech ZIP. `entry: "test"` reads `test.jsonl` (falling back to `train.jsonl`) as the main rows,
 * which is how a test set is built; the default reads `train.jsonl` and an optional `eval.jsonl`.
 */
export async function normalizeSpeechZip(
  zip: Uint8Array,
  opts: { purpose: SpeechPurpose; entry?: "train" | "test"; keepFiles?: boolean; onProgress?: (done: number, total: number) => void; signal?: AbortSignal }
): Promise<SpeechZipResult> {
  const rate = SPEECH_PURPOSE_RATE[opts.purpose];
  const layout = speechZipLayout(listZip(zip));
  const main = opts.entry === "test" ? (layout.test ?? layout.train) : layout.train;
  const mainName: SpeechZipResult["source"] = main && main === layout.test ? "test.jsonl" : "train.jsonl";
  const empty = (reason: string): SpeechZipResult => ({
    files: [],
    trainJsonl: "",
    source: mainName,
    clips: [],
    sample: [],
    report: { rows: 0, okRows: 0, trainRows: 0, evalRows: 0, totalSeconds: 0, sampleRate: rate, problems: [], blocked: true, blockReason: reason },
  });
  if (!main) {
    return empty(opts.entry === "test" ? "The ZIP needs a test.jsonl (or train.jsonl) at its top level, next to the audio/ folder." : "The ZIP needs a train.jsonl at its top level, next to the audio/ folder.");
  }
  const wanted = [main.name, ...(opts.entry === "test" ? [] : layout.eval ? [layout.eval.name] : [])];
  const texts = extractZip(zip, wanted);
  const decoder = new TextDecoder();
  const lines = (entry: ZipListingEntry) => (decoder.decode(texts[entry.name]).replace(/^﻿/, "").split(/\r?\n/).map((raw, i) => ({ raw: raw.trim(), line: i + 1 })).filter((l) => l.raw));

  type Pending = { file: SpeechProblem["file"]; line: number; row: Record<string, unknown>; src: string; audio: string };
  const problems: SpeechProblem[] = [];
  let problemCount = 0;
  const addProblem = (p: SpeechProblem) => {
    problemCount += 1;
    if (problems.length < MAX_PROBLEMS) problems.push(p);
  };
  const exists = (p: string) => layout.audio.has(p);
  const pending: Pending[] = [];
  let totalRows = 0;
  const collect = (entry: ZipListingEntry, file: SpeechProblem["file"]) => {
    for (const { raw, line } of lines(entry)) {
      totalRows += 1;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        addProblem({ file, line, why: "not valid JSON" });
        continue;
      }
      const r = validateSpeechRow(parsed, { audioExists: exists });
      if (!r.ok) {
        addProblem({ file, line, audio: typeof (parsed as { audio?: unknown })?.audio === "string" ? (parsed as { audio: string }).audio : undefined, why: r.why });
        continue;
      }
      const row = parsed as Record<string, unknown>;
      const audio = normalizeAudioPath(row.audio as string);
      pending.push({ file, line, row, src: layout.audio.get(audio)!.zipName, audio });
    }
  };
  collect(main, mainName);
  const mainCount = pending.length;
  if (opts.entry !== "test" && layout.eval) collect(layout.eval, "eval.jsonl");

  // One clip at a time: decode, check the length, remember the plan (and the bytes, when asked to keep them).
  const unique = [...new Set(pending.map((p) => p.src))];
  const clipBySrc = new Map<string, SpeechClipPlan | { error: string }>();
  const usedNames = new Set<string>();
  const files: { relpath: string; bytes: Uint8Array }[] = [];
  let done = 0;
  for (const src of unique) {
    if (opts.signal?.aborted) throw new Error("Cancelled");
    try {
      const bytes = extractZip(zip, [src])[src];
      if (!bytes || bytes.byteLength === 0) throw new Error("the file is empty");
      const clip = await normalizeClip(bytes, rate);
      if (clip.durationSec < SPEECH_MIN_CLIP_SEC) clipBySrc.set(src, { error: `is shorter than ${SPEECH_MIN_CLIP_SEC} s (${clip.durationSec.toFixed(2)} s)` });
      else if (clip.durationSec > SPEECH_MAX_CLIP_SEC) clipBySrc.set(src, { error: `is longer than ${SPEECH_MAX_CLIP_SEC} s (${clip.durationSec.toFixed(1)} s): a Whisper window is 30 s` });
      else {
        const stem = stemOf(src);
        let relpath = `audio/${stem}.wav`;
        for (let n = 2; usedNames.has(relpath); n++) relpath = `audio/${stem}-${n}.wav`;
        usedNames.add(relpath);
        clipBySrc.set(src, { src, relpath, bytes: clip.wav.byteLength, durationSec: clip.durationSec });
        if (opts.keepFiles !== false) files.push({ relpath, bytes: clip.wav });
      }
    } catch (err) {
      clipBySrc.set(src, { error: `could not be read as audio (${err instanceof Error && err.message ? err.message : "decode failed"})` });
    }
    done += 1;
    opts.onProgress?.(done, unique.length);
  }

  const kept: { file: SpeechProblem["file"]; out: RowOut }[] = [];
  for (const p of pending) {
    const c = clipBySrc.get(p.src)!;
    if ("error" in c) {
      addProblem({ file: p.file, line: p.line, audio: p.audio, why: `audio ${JSON.stringify(p.audio)} ${c.error}` });
      continue;
    }
    kept.push({ file: p.file, out: { row: { ...p.row, audio: c.relpath }, clip: c } });
  }
  const trainKept = kept.filter((k) => k.file === mainName);
  const evalKept = kept.filter((k) => k.file === "eval.jsonl");
  const jsonl = (rows: typeof kept) => (rows.length ? rows.map((k) => JSON.stringify(k.out.row)).join("\n") + "\n" : "");

  // Only the clips some kept row uses are uploaded.
  const usedClips = new Map<string, SpeechClipPlan>();
  for (const k of kept) usedClips.set(k.out.clip.src, k.out.clip);
  const clips = [...usedClips.values()];
  const totalSeconds = clips.reduce((n, c) => n + c.durationSec, 0);

  const invalid = problemCount;
  const minMain = opts.entry === "test" ? MIN_SPEECH_EVAL_ROWS : MIN_SPEECH_ROWS;
  let blockReason: string | undefined;
  const first = problems.slice(0, 3).map((p) => `${p.file} line ${p.line}: ${p.why}`).join(" | ");
  if (totalRows === 0) blockReason = `${mainName} is empty.`;
  else if (invalid / totalRows > SPEECH_MAX_INVALID_FRACTION) {
    blockReason = `${invalid} of ${totalRows} rows cannot be used (the trainer stops above ${Math.round(SPEECH_MAX_INVALID_FRACTION * 100)}%). ${first}`;
  } else if (trainKept.length < minMain) {
    blockReason = `${mainName} has ${trainKept.length} usable rows; at least ${minMain} are needed.${first ? ` ${first}` : ""}`;
  } else if (layout.eval && opts.entry !== "test" && evalKept.length > 0 && evalKept.length < MIN_SPEECH_EVAL_ROWS) {
    blockReason = `eval.jsonl has ${evalKept.length} usable rows; at least ${MIN_SPEECH_EVAL_ROWS} are needed.`;
  }
  void mainCount;

  return {
    files,
    trainJsonl: jsonl(trainKept),
    ...(evalKept.length ? { evalJsonl: jsonl(evalKept) } : {}),
    source: mainName,
    clips,
    sample: trainKept.slice(0, 8).map((k) => ({
      audio: k.out.row.audio as string,
      text: String(k.out.row.text),
      ...(typeof k.out.row.speaker === "string" ? { speaker: k.out.row.speaker } : {}),
      durationSec: k.out.clip.durationSec,
    })),
    report: {
      rows: totalRows,
      okRows: kept.length,
      trainRows: trainKept.length,
      evalRows: evalKept.length,
      totalSeconds,
      sampleRate: rate,
      problems,
      blocked: blockReason !== undefined,
      ...(blockReason !== undefined ? { blockReason } : {}),
    },
  };
}

/** Produce the normalised bytes of some planned clips, again, straight from the ZIP (used while uploading, a batch at a time). */
export async function renderSpeechClips(zip: Uint8Array, clips: SpeechClipPlan[], purpose: SpeechPurpose): Promise<{ relpath: string; bytes: Uint8Array }[]> {
  const rate = SPEECH_PURPOSE_RATE[purpose];
  const raw = extractZip(zip, clips.map((c) => c.src));
  const out: { relpath: string; bytes: Uint8Array }[] = [];
  for (const c of clips) {
    const bytes = raw[c.src];
    if (!bytes) throw new Error(`${c.src} could not be read from the ZIP`);
    out.push({ relpath: c.relpath, bytes: (await normalizeClip(bytes, rate)).wav });
  }
  return out;
}

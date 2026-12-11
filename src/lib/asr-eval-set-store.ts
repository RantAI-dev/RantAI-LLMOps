/**
 * Test sets for speech recognition (ASR) evals.
 *
 * A set is a folder under `$RANTAI_DATA_DIR/asr-eval-sets/<id>/`:
 *
 *   meta.json    the record shown in the picker (`AsrEvalSet`)
 *   rows.jsonl   one `AsrEvalRow` per line: the clip path and what is said in it
 *   audio/...    the WAV clips the rows use, copied out of the ZIP
 *
 * The ZIP is built by the browser from a speech dataset (`normalizeSpeechZip`): `test.jsonl` (or `train.jsonl`)
 * and `audio/*.wav`, every clip already WAV PCM16 mono 16 kHz. It is still treated as hostile HERE, like the
 * vision test sets: names that escape the folder are refused, sizes are capped before anything is inflated (and
 * checked again once it is), every clip is parsed as the WAV it claims to be, and the set is built in a scratch
 * folder and renamed into place so a half-written set never shows up. Limits: ASR_EVAL_MAX_ROWS (1000),
 * ASR_EVAL_MAX_BYTES (300 MB) and ASR_EVAL_MAX_CLIP_BYTES (10 MB).
 */
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { atomicWrite, dataDir } from "@/lib/json-dir-store";
import {
  audioRelpathProblem,
  MIN_SPEECH_EVAL_ROWS,
  normalizeAudioPath,
  SPEECH_MAX_CLIP_SEC,
  SPEECH_MIN_CLIP_SEC,
  speechDatasetProblem,
  validateSpeechJsonl,
  validateSpeechRow,
} from "@/lib/speech-schema";
import { parseWav, WavError } from "@/lib/wav";
import { extractZip, listZip, type ZipListingEntry } from "@/modules/datasets/lib/vision-zip";

export type AsrEvalSet = {
  id: string;
  name: string;
  /** The spoken language every clip is transcribed with (a code like "id"). */
  language: string;
  rows: number;
  audioSeconds: number;
  source: "upload";
  createdAt: number;
};

/** One clip to score. `id` is its position in the set and never changes. */
export type AsrEvalRow = { id: number; audio: string; text: string; speaker?: string };

export type AsrEvalLimits = { maxRows: number; maxBytes: number; maxClipBytes: number };

const intEnv = (v: string | undefined, fallback: number): number => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function asrEvalLimits(env: Record<string, string | undefined> = process.env): AsrEvalLimits {
  return {
    maxRows: intEnv(env.ASR_EVAL_MAX_ROWS, 1000),
    maxBytes: intEnv(env.ASR_EVAL_MAX_BYTES, 300 * 1024 * 1024),
    maxClipBytes: intEnv(env.ASR_EVAL_MAX_CLIP_BYTES, 10 * 1024 * 1024),
  };
}

/** A refused upload; `status` is the HTTP code the route answers with. */
export class AsrEvalSetError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 = 400
  ) {
    super(message);
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const slugify = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 80).replace(/-$/, "");
/** More entries than any honest set of <= 1000 clips has. */
const MAX_ZIP_ENTRIES = 20_000;
const MAX_NAME_CHARS = 120;
const ASR_RATE = 16_000;

export const isAsrEvalSetId = (id: string): boolean => ID.test(id);
const checkId = (id: string): void => {
  if (!ID.test(id)) throw new AsrEvalSetError(`Invalid eval set id: ${JSON.stringify(id)}`, 400);
};

const root = () => path.join(/*turbopackIgnore: true*/ dataDir(), "asr-eval-sets");
const setDir = (id: string) => path.join(/*turbopackIgnore: true*/ root(), id);
const mb = (bytes: number) => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

const isJunk = (name: string) => name.endsWith("/") || name.startsWith("__MACOSX/") || /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(name);

/** The row file and the audio of a ZIP listing: `test.jsonl` before `train.jsonl`, one wrapper folder stripped. */
function layoutOf(listing: ZipListingEntry[]): { rows: ZipListingEntry | null; rowsName: string; audio: Map<string, { zipName: string; size: number }> } {
  const files = listing.filter((e) => !isJunk(e.name));
  const names = new Set(files.map((f) => f.name));
  let prefix = "";
  if (!names.has("test.jsonl") && !names.has("train.jsonl")) {
    const wrappers = new Set(files.map((f) => /^([^/]+\/)(?:test|train)\.jsonl$/.exec(f.name)?.[1]).filter((p): p is string => !!p));
    if (wrappers.size === 1) prefix = [...wrappers][0]!;
  }
  let test: ZipListingEntry | null = null;
  let train: ZipListingEntry | null = null;
  const audio = new Map<string, { zipName: string; size: number }>();
  for (const f of files) {
    if (!f.name.startsWith(prefix)) continue;
    const rel = f.name.slice(prefix.length);
    if (rel === "test.jsonl") test = f;
    else if (rel === "train.jsonl") train = f;
    else if (rel.startsWith("audio/")) audio.set(rel, { zipName: f.name, size: f.size });
  }
  return { rows: test ?? train, rowsName: test ? "test.jsonl" : "train.jsonl", audio };
}

/**
 * Build a test set from the bytes of a ZIP. Throws `AsrEvalSetError` (with the HTTP status) when the ZIP cannot be
 * used, saying why in words a person can act on.
 */
export async function createAsrEvalSetFromZip(input: { name: string; language: string; zip: Uint8Array; limits?: AsrEvalLimits }): Promise<AsrEvalSet> {
  const lim = input.limits ?? asrEvalLimits();
  const name = input.name.trim();
  if (!name) throw new AsrEvalSetError("Test set name is required");
  if (name.length > MAX_NAME_CHARS) throw new AsrEvalSetError(`The name may be at most ${MAX_NAME_CHARS} characters`);
  const id = slugify(name);
  if (!id || !ID.test(id)) throw new AsrEvalSetError("Test set name is required (use letters and numbers)");
  const language = input.language.trim().toLowerCase() || "id";
  if (!/^[a-z]{2,3}$/.test(language)) throw new AsrEvalSetError('Language must be a code like "id" or "en"');
  if (await exists(setDir(id))) {
    throw new AsrEvalSetError(`A test set named "${id}" already exists. Use another name or delete it first.`, 409);
  }
  // Before anything is inflated.
  if (input.zip.byteLength > lim.maxBytes) throw new AsrEvalSetError(`The ZIP is larger than ${mb(lim.maxBytes)}`, 413);

  let listing: ZipListingEntry[];
  try {
    listing = listZip(input.zip);
  } catch {
    throw new AsrEvalSetError("The file is not a valid ZIP archive");
  }
  if (listing.length > MAX_ZIP_ENTRIES) throw new AsrEvalSetError(`The ZIP has more than ${MAX_ZIP_ENTRIES} entries`, 413);
  const layout = layoutOf(listing);
  if (!layout.rows) throw new AsrEvalSetError("The ZIP has no test.jsonl or train.jsonl (the rows to score), with the clips under audio/");
  const jsonlCap = Math.min(lim.maxBytes, 20 * 1024 * 1024);
  if (layout.rows.size > jsonlCap) throw new AsrEvalSetError(`${layout.rowsName} is larger than ${mb(jsonlCap)}`, 413);

  const rowsBytes = extractZip(input.zip, [layout.rows.name])[layout.rows.name];
  if (!rowsBytes) throw new AsrEvalSetError(`${layout.rowsName} could not be read from the ZIP`);
  if (rowsBytes.byteLength > jsonlCap) throw new AsrEvalSetError(`${layout.rowsName} is larger than ${mb(jsonlCap)}`, 413);
  const text = new TextDecoder().decode(rowsBytes);
  const opts = { audioExists: (p: string) => layout.audio.has(p), normalized: true };
  const report = validateSpeechJsonl(text, opts);
  const problem = speechDatasetProblem(report, "test set", MIN_SPEECH_EVAL_ROWS);
  if (problem) throw new AsrEvalSetError(problem);

  const rows: AsrEvalRow[] = [];
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue; // counted as invalid by the report (within the 2% allowance)
    }
    if (!validateSpeechRow(parsed, opts).ok) continue;
    const r = parsed as { audio: string; text: string; speaker?: string };
    rows.push({ id: rows.length, audio: normalizeAudioPath(r.audio), text: r.text.trim(), ...(r.speaker ? { speaker: r.speaker } : {}) });
  }
  if (rows.length > lim.maxRows) {
    throw new AsrEvalSetError(`The test set has ${rows.length} rows; at most ${lim.maxRows} are allowed (a run sends every clip to the live model)`, 413);
  }

  // Only the clips the rows use are kept; their declared sizes are capped before any is inflated.
  const used = [...new Set(rows.map((r) => r.audio))];
  let declared = 0;
  for (const p of used) {
    const size = layout.audio.get(p)!.size;
    if (size > lim.maxClipBytes) throw new AsrEvalSetError(`${p} is larger than ${mb(lim.maxClipBytes)}`, 413);
    declared += size;
  }
  if (declared > lim.maxBytes) throw new AsrEvalSetError(`The audio adds up to more than ${mb(lim.maxBytes)}`, 413);

  // Written into a scratch folder first, then renamed into place.
  await fs.mkdir(/*turbopackIgnore: true*/ root(), { recursive: true });
  const tmp = path.join(/*turbopackIgnore: true*/ root(), `.tmp-${crypto.randomUUID()}`);
  try {
    let total = 0;
    let seconds = 0;
    for (const p of used) {
      const zipName = layout.audio.get(p)!.zipName;
      const bytes = extractZip(input.zip, [zipName])[zipName];
      if (!bytes) throw new AsrEvalSetError(`${p} could not be read from the ZIP`);
      // The size in a ZIP header is a claim; what came out is the fact.
      if (bytes.byteLength > lim.maxClipBytes) throw new AsrEvalSetError(`${p} is larger than ${mb(lim.maxClipBytes)}`, 413);
      total += bytes.byteLength;
      if (total > lim.maxBytes) throw new AsrEvalSetError(`The audio adds up to more than ${mb(lim.maxBytes)}`, 413);
      let info: ReturnType<typeof parseWav>;
      try {
        info = parseWav(bytes);
      } catch (err) {
        throw new AsrEvalSetError(`${p} is not a usable WAV file (${err instanceof WavError ? err.message : "unreadable"})`);
      }
      if (info.format !== "pcm16" || info.channels !== 1 || info.sampleRate !== ASR_RATE) {
        throw new AsrEvalSetError(`${p} must be WAV PCM16 mono ${ASR_RATE / 1000} kHz (it is ${info.format}, ${info.channels} channel(s), ${info.sampleRate} Hz). Upload the set through this page, which converts the audio first.`);
      }
      if (info.durationSec > SPEECH_MAX_CLIP_SEC) throw new AsrEvalSetError(`${p} is ${info.durationSec.toFixed(1)} s long; a clip may be at most ${SPEECH_MAX_CLIP_SEC} s`);
      if (info.durationSec < SPEECH_MIN_CLIP_SEC) throw new AsrEvalSetError(`${p} is ${info.durationSec.toFixed(2)} s long; a clip must be at least ${SPEECH_MIN_CLIP_SEC} s`);
      seconds += info.durationSec;
      const dest = audioPath(tmp, p);
      if (!dest) throw new AsrEvalSetError(`${p} is not a valid audio path`);
      await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(dest), { recursive: true });
      await fs.writeFile(/*turbopackIgnore: true*/ dest, bytes);
    }
    const set: AsrEvalSet = { id, name, language, rows: rows.length, audioSeconds: Math.round(seconds * 10) / 10, source: "upload", createdAt: Date.now() };
    await atomicWrite(path.join(/*turbopackIgnore: true*/ tmp, "rows.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await atomicWrite(path.join(/*turbopackIgnore: true*/ tmp, "meta.json"), JSON.stringify(set));
    try {
      await fs.rename(/*turbopackIgnore: true*/ tmp, setDir(id));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // Another upload with the same name won the race.
      if (code === "EEXIST" || code === "ENOTEMPTY") throw new AsrEvalSetError(`A test set named "${id}" already exists. Use another name or delete it first.`, 409);
      throw err;
    }
    return set;
  } catch (err) {
    await fs.rm(/*turbopackIgnore: true*/ tmp, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(/*turbopackIgnore: true*/ p);
    return true;
  } catch {
    return false;
  }
}

/** `<base>/audio/...` for a validated relative audio path, or null when it would leave `<base>/audio`. */
function audioPath(base: string, relpath: string): string | null {
  if (audioRelpathProblem(relpath, true) !== null) return null;
  const audioRoot = path.resolve(base, "audio");
  const full = path.resolve(base, relpath);
  return full.startsWith(audioRoot + path.sep) ? full : null;
}

export async function listAsrEvalSets(): Promise<AsrEvalSet[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoAsrSets();
  let names: string[];
  try {
    names = await fs.readdir(/*turbopackIgnore: true*/ root());
  } catch {
    return [];
  }
  const sets: AsrEvalSet[] = [];
  for (const n of names) {
    if (!ID.test(n)) continue; // scratch folders (.tmp-*) and strangers
    try {
      sets.push(JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ root(), n, "meta.json"), "utf8")) as AsrEvalSet);
    } catch {
      /* a folder without a readable meta.json is not a set */
    }
  }
  return sets.sort((a, b) => b.createdAt - a.createdAt);
}

/** Throws `AsrEvalSetError` for an invalid id (callers answer 400); null when there is no such set. */
export async function getAsrEvalSet(id: string): Promise<AsrEvalSet | null> {
  checkId(id);
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoAsrSets().find((s) => s.id === id) ?? null;
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ setDir(id), "meta.json"), "utf8")) as AsrEvalSet;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[asr-eval-sets] read failed:", err);
    return null;
  }
}

/** Every row of a set, in order. Null when the set does not exist. */
export async function readAsrEvalRows(id: string): Promise<AsrEvalRow[] | null> {
  checkId(id);
  try {
    const text = await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ setDir(id), "rows.jsonl"), "utf8");
    return text
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as AsrEvalRow);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[asr-eval-sets] rows read failed:", err);
    return null;
  }
}

/**
 * One stored clip. `relpath` is checked like an upload's (under `audio/`, `.wav`, no `..`) and resolved inside the
 * set's own folder. Null when it is not there.
 */
export async function readAsrEvalAudio(id: string, relpath: string): Promise<Uint8Array | null> {
  checkId(id);
  const file = audioPath(setDir(id), relpath);
  if (!file) return null;
  try {
    const st = await fs.lstat(/*turbopackIgnore: true*/ file);
    if (!st.isFile()) return null;
    return new Uint8Array(await fs.readFile(/*turbopackIgnore: true*/ file));
  } catch {
    return null;
  }
}

export async function deleteAsrEvalSet(id: string): Promise<void> {
  checkId(id);
  await fs.rm(/*turbopackIgnore: true*/ setDir(id), { recursive: true, force: true });
}

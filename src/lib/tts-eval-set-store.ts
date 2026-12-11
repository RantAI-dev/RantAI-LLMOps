/**
 * Text sets for text-to-speech (TTS) evals.
 *
 * A set is a folder under `$RANTAI_DATA_DIR/tts-eval-sets/<id>/`:
 *
 *   meta.json    the record shown in the picker (`TtsEvalSet`)
 *   rows.jsonl   one `TtsEvalRow` per line: a sentence the voice is asked to say
 *
 * The upload is a JSONL file, one sentence per line: `{"text": "..."}` or `{"id": "...", "text": "..."}`. There is no
 * audio: the voice makes it during the run. The file is treated as untrusted (size capped before it is read, every
 * line parsed, the whole upload refused if one line is not usable), and the set is built in a scratch folder and
 * renamed into place so a half-written set never shows up. Limits: TTS_EVAL_MAX_ROWS (500), 300 characters a
 * sentence, 1 MB a file.
 */
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { atomicWrite, dataDir } from "@/lib/json-dir-store";

export type TtsEvalSet = {
  id: string;
  name: string;
  /** Language of the sentences (a code like "id"); the judge transcribes in it. */
  language: string;
  rows: number;
  /** Total characters over all sentences. */
  chars: number;
  /** Sentences with a digit in them: the voice reads numbers as words, but the score compares the text as written. */
  rowsWithDigits?: number;
  createdAt: number;
};

/** One sentence to speak. `id` is its position in the set and never changes; `sourceId` is the id given in the file, if any. */
export type TtsEvalRow = { id: number; text: string; sourceId?: string };

export type TtsEvalLimits = { maxRows: number; maxBytes: number; minChars: number; maxChars: number };

const intEnv = (v: string | undefined, fallback: number): number => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function ttsEvalLimits(env: Record<string, string | undefined> = process.env): TtsEvalLimits {
  return { maxRows: intEnv(env.TTS_EVAL_MAX_ROWS, 500), maxBytes: 1024 * 1024, minChars: 2, maxChars: 300 };
}

/** A refused upload; `status` is the HTTP code the route answers with. */
export class TtsEvalSetError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 = 400
  ) {
    super(message);
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const slugify = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 80).replace(/-$/, "");
const MAX_NAME_CHARS = 120;

export const isTtsEvalSetId = (id: string): boolean => ID.test(id);
const checkId = (id: string): void => {
  if (!ID.test(id)) throw new TtsEvalSetError(`Invalid text set id: ${JSON.stringify(id)}`, 400);
};

const root = () => path.join(/*turbopackIgnore: true*/ dataDir(), "tts-eval-sets");
const setDir = (id: string) => path.join(/*turbopackIgnore: true*/ root(), id);

/**
 * Parse the JSONL text of an upload into rows. Throws `TtsEvalSetError` naming the first bad line. Blank lines are
 * skipped; a line may be `{text}` or `{id, text}` (id: a string or a number, kept as `sourceId`).
 */
export function parseTtsEvalRows(text: string, lim: TtsEvalLimits = ttsEvalLimits()): TtsEvalRow[] {
  const rows: TtsEvalRow[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const where = `Line ${i + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new TtsEvalSetError(`${where} is not valid JSON. Each line must be like {"text": "Selamat pagi."}.`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new TtsEvalSetError(`${where} must be a JSON object with a "text" field.`);
    const o = parsed as Record<string, unknown>;
    if (typeof o.text !== "string") throw new TtsEvalSetError(`${where} has no "text" string.`);
    const t = o.text.trim();
    if (t.length < lim.minChars) throw new TtsEvalSetError(`${where}: the text must be at least ${lim.minChars} characters.`);
    if (t.length > lim.maxChars) throw new TtsEvalSetError(`${where}: the text is ${t.length} characters; at most ${lim.maxChars} are allowed.`);
    if (o.id !== undefined && typeof o.id !== "string" && typeof o.id !== "number") throw new TtsEvalSetError(`${where}: "id" must be a string or a number.`);
    if (rows.length >= lim.maxRows) throw new TtsEvalSetError(`The text set has more than ${lim.maxRows} sentences; at most ${lim.maxRows} are allowed (a run speaks and transcribes every one).`, 413);
    rows.push({ id: rows.length, text: t, ...(o.id !== undefined ? { sourceId: String(o.id).slice(0, 80) } : {}) });
  }
  if (rows.length === 0) throw new TtsEvalSetError("The file has no sentences. Put one JSON object per line, like {\"text\": \"Selamat pagi.\"}.");
  return rows;
}

/** Build a set from the bytes of a JSONL file. Throws `TtsEvalSetError` (with the HTTP status) saying why in words a person can act on. */
export async function createTtsEvalSet(input: { name: string; language?: string; jsonl: Uint8Array; limits?: TtsEvalLimits }): Promise<TtsEvalSet> {
  const lim = input.limits ?? ttsEvalLimits();
  const name = input.name.trim();
  if (!name) throw new TtsEvalSetError("Text set name is required");
  if (name.length > MAX_NAME_CHARS) throw new TtsEvalSetError(`The name may be at most ${MAX_NAME_CHARS} characters`);
  const id = slugify(name);
  if (!id || !ID.test(id)) throw new TtsEvalSetError("Text set name is required (use letters and numbers)");
  const language = (input.language ?? "").trim().toLowerCase() || "id";
  if (!/^[a-z]{2,3}$/.test(language)) throw new TtsEvalSetError('Language must be a code like "id" or "en"');
  if (input.jsonl.byteLength > lim.maxBytes) throw new TtsEvalSetError(`The file is larger than ${Math.round(lim.maxBytes / 1024)} KB`, 413);
  if (await exists(setDir(id))) throw new TtsEvalSetError(`A text set named "${id}" already exists. Use another name or delete it first.`, 409);

  const rows = parseTtsEvalRows(new TextDecoder().decode(input.jsonl), lim);
  const set: TtsEvalSet = {
    id,
    name,
    language,
    rows: rows.length,
    chars: rows.reduce((n, r) => n + r.text.length, 0),
    rowsWithDigits: rows.filter((r) => /\d/.test(r.text)).length,
    createdAt: Date.now(),
  };
  await fs.mkdir(/*turbopackIgnore: true*/ root(), { recursive: true });
  const tmp = path.join(/*turbopackIgnore: true*/ root(), `.tmp-${crypto.randomUUID()}`);
  try {
    await atomicWrite(path.join(/*turbopackIgnore: true*/ tmp, "rows.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await atomicWrite(path.join(/*turbopackIgnore: true*/ tmp, "meta.json"), JSON.stringify(set));
    try {
      await fs.rename(/*turbopackIgnore: true*/ tmp, setDir(id));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // Another upload with the same name won the race.
      if (code === "EEXIST" || code === "ENOTEMPTY") throw new TtsEvalSetError(`A text set named "${id}" already exists. Use another name or delete it first.`, 409);
      throw err;
    }
    return set;
  } catch (err) {
    await fs.rm(/*turbopackIgnore: true*/ tmp, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/** The note shown after an upload with numbers in it, or null. Not a refusal: the voice reads them as words. */
export function ttsEvalSetWarning(set: Pick<TtsEvalSet, "rowsWithDigits">): string | null {
  const n = set.rowsWithDigits ?? 0;
  return n > 0 ? `${n} sentence${n === 1 ? " has" : "s have"} numbers in them: numbers are spoken as words but scored as written, so those sentences will score worse than they sound.` : null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(/*turbopackIgnore: true*/ p);
    return true;
  } catch {
    return false;
  }
}

export async function listTtsEvalSets(): Promise<TtsEvalSet[]> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoTtsSets();
  let names: string[];
  try {
    names = await fs.readdir(/*turbopackIgnore: true*/ root());
  } catch {
    return [];
  }
  const sets: TtsEvalSet[] = [];
  for (const n of names) {
    if (!ID.test(n)) continue; // scratch folders (.tmp-*) and strangers
    try {
      sets.push(JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ root(), n, "meta.json"), "utf8")) as TtsEvalSet);
    } catch {
      /* a folder without a readable meta.json is not a set */
    }
  }
  return sets.sort((a, b) => b.createdAt - a.createdAt);
}

/** Throws `TtsEvalSetError` for an invalid id (callers answer 400); null when there is no such set. */
export async function getTtsEvalSet(id: string): Promise<TtsEvalSet | null> {
  checkId(id);
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoTtsSets().find((s) => s.id === id) ?? null;
  try {
    return JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ setDir(id), "meta.json"), "utf8")) as TtsEvalSet;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[tts-eval-sets] read failed:", err);
    return null;
  }
}

/** Every sentence of a set, in order. Null when the set does not exist. */
export async function readTtsEvalRows(id: string): Promise<TtsEvalRow[] | null> {
  checkId(id);
  try {
    const text = await fs.readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ setDir(id), "rows.jsonl"), "utf8");
    return text
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as TtsEvalRow);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("[tts-eval-sets] rows read failed:", err);
    return null;
  }
}

export async function deleteTtsEvalSet(id: string): Promise<void> {
  checkId(id);
  await fs.rm(/*turbopackIgnore: true*/ setDir(id), { recursive: true, force: true });
}

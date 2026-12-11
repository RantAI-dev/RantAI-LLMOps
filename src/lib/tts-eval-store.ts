/**
 * Server-side record of text-to-speech eval runs, one JSON file per run under `$RANTAI_DATA_DIR/tts-eval-runs`,
 * plus the audio of each run under `tts-eval-runs/<id>/audio/<n>.wav` (what the voice said for sentence n), so the
 * result can be listened to afterwards. Same shape and reasons as the ASR eval store: a run starts on the server and
 * writes its progress here, so it survives leaving the page, and past runs stay comparable (the base voice and the
 * fine-tune on the same text set, with the same judge, side by side). Deleting or pruning a run removes its audio.
 */
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { createJsonDirStore, dataDir } from "@/lib/json-dir-store";
import { buildTtsReport, isTtsRating, type TtsCase, type TtsRating, type TtsReport } from "@/lib/tts-eval";

export type TtsEvalStatus = "running" | "done" | "error" | "interrupted";

export type TtsEvalProgress = {
  completed: number;
  total: number;
  /** Sentences whose request failed so far (not scored). */
  errors: number;
};

export type TtsEvalRun = {
  id: string;
  setId: string;
  setName: string;
  /** The served voice the person picked. */
  model: string;
  /** The served speech recognition model that transcribed the speech. Two runs compare only with the same judge. */
  judgeModel: string;
  language: string;
  seed: number;
  status: TtsEvalStatus;
  startedAt: number;
  finishedAt?: number;
  updatedAt: number;
  progress: TtsEvalProgress;
  /** First request error, for the banner. */
  errorSample?: string;
  error?: string;
  report?: TtsReport;
  cases?: TtsCase[];
};

/** A run without its per-sentence cases: enough to list history cheaply. */
export type TtsEvalRunSummary = Omit<TtsEvalRun, "cases">;

const STALE_MS = 10 * 60 * 1000;
const KEEP_RUNS = 100;
const DIR = "tts-eval-runs";

const store = createJsonDirStore<TtsEvalRun>({
  dirName: DIR,
  keep: KEEP_RUNS,
  staleMs: STALE_MS,
  heavy: ["cases"],
  sortKey: "startedAt",
});

const RUN_ID = /^[A-Za-z0-9-]+$/;
const runDir = (id: string) => {
  if (!RUN_ID.test(id)) throw new Error(`Invalid id: ${JSON.stringify(id)}`);
  return path.join(/*turbopackIgnore: true*/ dataDir(), DIR, id);
};
const audioFile = (id: string, n: number) => path.join(/*turbopackIgnore: true*/ runDir(id), "audio", `${n}.wav`);

export async function createTtsEvalRun(input: {
  setId: string;
  setName: string;
  model: string;
  judgeModel: string;
  language: string;
  seed: number;
  total: number;
}): Promise<TtsEvalRun> {
  const now = Date.now();
  return store.create({
    id: crypto.randomUUID(),
    setId: input.setId,
    setName: input.setName,
    model: input.model,
    judgeModel: input.judgeModel,
    language: input.language,
    seed: input.seed,
    status: "running",
    startedAt: now,
    updatedAt: now,
    progress: { completed: 0, total: input.total, errors: 0 },
  });
}

export async function readTtsEvalRun(id: string) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoTtsRun(id);
  return store.read(id);
}
export const saveTtsEvalRun = (run: TtsEvalRun) => store.save(run);
export const listTtsEvalRuns = async (): Promise<TtsEvalRunSummary[]> => {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoTtsRuns();
  return (await store.list()) as TtsEvalRunSummary[];
};

/** Remove a run and its audio. Throws on an invalid id (callers answer 400). */
export async function deleteTtsEvalRun(id: string): Promise<void> {
  const dir = runDir(id);
  await store.remove(id);
  await fs.rm(/*turbopackIgnore: true*/ dir, { recursive: true, force: true });
}

/** Keep the newest runs (a run still going is never pruned); their audio goes with them. */
export async function pruneTtsEvalRuns(): Promise<void> {
  try {
    const all = await listTtsEvalRuns();
    await Promise.all(all.filter((r) => r.status !== "running").slice(KEEP_RUNS).map((r) => deleteTtsEvalRun(r.id)));
  } catch (err) {
    console.error(`[${DIR}] prune failed:`, err);
  }
}

/**
 * Store what the voice said for sentence `n`. Skipped when the run has been deleted meanwhile (a run still going must
 * not bring its folder back).
 */
export async function saveTtsEvalAudio(id: string, n: number, wav: Uint8Array): Promise<void> {
  if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid case number: ${n}`);
  try {
    await fs.access(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dataDir(), DIR, `${id}.json`));
  } catch {
    return;
  }
  const file = audioFile(id, n);
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  await fs.writeFile(/*turbopackIgnore: true*/ file, wav);
}

/** The audio of sentence `n` of a run, or null when it is not there. Throws on an invalid run id or case number. */
export async function readTtsEvalAudio(id: string, n: number): Promise<Uint8Array | null> {
  if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid case number: ${n}`);
  try {
    return new Uint8Array(await fs.readFile(/*turbopackIgnore: true*/ audioFile(id, n)));
  } catch {
    return null;
  }
}

// Ratings are written one at a time per process, so two quick clicks never overwrite each other's change.
let ratingChain: Promise<unknown> = Promise.resolve();

export class TtsRatingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409
  ) {
    super(message);
  }
}

/** Set (1..5) or clear (null) a person's rating of sentence `n`, and rebuild the report so `mosLite` follows. Returns the new report. */
export function rateTtsEvalCase(runId: string, n: number, rating: TtsRating | null): Promise<TtsReport> {
  const job = ratingChain.then(async () => {
    if (rating !== null && !isTtsRating(rating)) throw new TtsRatingError("rating must be a whole number from 1 to 5, or null", 400);
    const run = await readTtsEvalRun(runId);
    if (!run) throw new TtsRatingError("Run not found", 404);
    if (run.status !== "done" || !run.cases) throw new TtsRatingError("Only a finished run can be rated", 409);
    const c = run.cases.find((x) => x.id === n);
    if (!c) throw new TtsRatingError("Case not found", 404);
    if (c.error) throw new TtsRatingError("This sentence has no audio to rate (its request failed)", 409);
    if (rating === null) delete c.rating;
    else c.rating = rating;
    const report = buildTtsReport(run.cases);
    await saveTtsEvalRun({ ...run, report });
    return report;
  });
  ratingChain = job.catch(() => {});
  return job;
}


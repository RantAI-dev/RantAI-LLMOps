/**
 * Server-side record of speech recognition eval runs, one JSON file per run under
 * `$RANTAI_DATA_DIR/asr-eval-runs`. Same shape and reasons as the VLM and Decision eval stores: a run starts on
 * the server and writes its progress here, so it survives leaving the page, and past runs stay comparable (the
 * base and the fine-tune on the same set, side by side).
 */
import crypto from "node:crypto";

import type { AsrCase, AsrReport } from "@/lib/asr-eval";
import { createJsonDirStore } from "@/lib/json-dir-store";

export type AsrEvalStatus = "running" | "done" | "error" | "interrupted";

export type AsrEvalProgress = {
  completed: number;
  total: number;
  /** Clips whose request failed so far (not scored). */
  errors: number;
};

export type AsrEvalRun = {
  id: string;
  setId: string;
  setName: string;
  /** The served model name the person picked. */
  model: string;
  language: string;
  status: AsrEvalStatus;
  startedAt: number;
  finishedAt?: number;
  updatedAt: number;
  progress: AsrEvalProgress;
  /** First request error, for the banner. */
  errorSample?: string;
  error?: string;
  report?: AsrReport;
  cases?: AsrCase[];
};

/** A run without its per-clip cases: enough to list history cheaply. */
export type AsrEvalRunSummary = Omit<AsrEvalRun, "cases">;

const STALE_MS = 10 * 60 * 1000;
const KEEP_RUNS = 200;

const store = createJsonDirStore<AsrEvalRun>({
  dirName: "asr-eval-runs",
  keep: KEEP_RUNS,
  staleMs: STALE_MS,
  heavy: ["cases"],
  sortKey: "startedAt",
});

export async function createAsrEvalRun(input: { setId: string; setName: string; model: string; language: string; total: number }): Promise<AsrEvalRun> {
  const now = Date.now();
  return store.create({
    id: crypto.randomUUID(),
    setId: input.setId,
    setName: input.setName,
    model: input.model,
    language: input.language,
    status: "running",
    startedAt: now,
    updatedAt: now,
    progress: { completed: 0, total: input.total, errors: 0 },
  });
}

export async function readAsrEvalRun(id: string) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoAsrRun(id);
  return store.read(id);
}
export const saveAsrEvalRun = (run: AsrEvalRun) => store.save(run);
export const deleteAsrEvalRun = (id: string) => store.remove(id);
export const pruneAsrEvalRuns = () => store.prune();
export const listAsrEvalRuns = async (): Promise<AsrEvalRunSummary[]> => {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/speech")).demoAsrRuns();
  return (await store.list()) as AsrEvalRunSummary[];
};

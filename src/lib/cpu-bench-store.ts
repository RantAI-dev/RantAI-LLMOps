/**
 * CPU benchmark history: one JSON file per result under the data dir (`cpu-bench/`). Results come from the
 * deployer's benchmark (kept the first time its finished status is read) or are pasted from another machine.
 */
import crypto from "node:crypto";

import type { CpuBenchRecordBody, BenchAccuracy, PeregrineBenchStatus } from "@/lib/cpu-bench";
import { createJsonDirStore, type StoredRecord } from "@/lib/json-dir-store";

export type CpuBenchRecord = StoredRecord & CpuBenchRecordBody;

const store = createJsonDirStore<CpuBenchRecord>({
  dirName: "cpu-bench",
  keep: 500,
  staleMs: 60_000,
  heavy: [],
  sortKey: "createdAt",
});

/** Same benchmark, same id: the deployer's status is read many times, the result must be stored once. */
export function benchRecordId(startedAt: string, file: string): string {
  return crypto.createHash("sha256").update(`${startedAt}|${file}`).digest("hex").slice(0, 32);
}

/** The record a finished deployer benchmark turns into, or null while it has not finished (or has no result). */
export function recordFromStatus(status: PeregrineBenchStatus | null | undefined): CpuBenchRecord | null {
  if (!status || status.phase !== "done" || !status.result || !status.target) return null;
  const { result, target } = status;
  const finished = Date.parse(result.finishedAt);
  const createdAt = Number.isFinite(finished) ? finished : Date.now();
  return {
    id: benchRecordId(result.startedAt, result.file),
    status: "done",
    updatedAt: createdAt,
    createdAt,
    machine: { kind: "box" },
    model: {
      label: target.label,
      source: target.source,
      ...(target.hfRepo ? { hfRepo: target.hfRepo } : {}),
      file: result.file,
      quant: result.quant,
      ...(target.fineTuneTag ? { fineTuneTag: target.fineTuneTag } : {}),
      fileBytes: result.fileBytes,
    },
    result: {
      prefillTokS: result.prefillTokS,
      decodeTokS: result.decodeTokS,
      ttftMsApprox: result.ttftMsApprox,
      peakRamBytes: result.peakRamBytes,
      peakAnonBytes: result.peakAnonBytes ?? null,
      ramNeededBytes: result.ramNeededBytes ?? null,
      simdTier: result.simdTier,
      threads: result.threads,
      promptTokens: result.promptTokens,
      tokens: result.tokens,
    },
  };
}

/** Keep a finished benchmark once. Returns the stored record, or null when the status is not a finished result. */
export async function persistFinishedBench(status: PeregrineBenchStatus | null | undefined): Promise<CpuBenchRecord | null> {
  const rec = recordFromStatus(status);
  if (!rec) return null;
  const existing = await store.read(rec.id);
  if (existing) return existing; // already kept (an accuracy link made since must not be overwritten)
  await store.create(rec);
  await store.prune();
  return rec;
}

export async function createPastedBench(body: Omit<CpuBenchRecordBody, "createdAt">): Promise<CpuBenchRecord> {
  const now = Date.now();
  const rec: CpuBenchRecord = { id: crypto.randomUUID(), status: "done", updatedAt: now, createdAt: now, ...body };
  await store.create(rec);
  await store.prune();
  return rec;
}

export async function listBenchmarks() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/edge")).demoBenchmarks();
  return store.list();
}
export async function readBenchmark(id: string) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return (await import("@/lib/demo/edge")).demoBenchmark(id);
  return store.read(id);
}
export const deleteBenchmark = (id: string) => store.remove(id);

/** Link (or, with null, unlink) the accuracy comparison. Returns the updated record, or null when there is none. */
export async function setBenchAccuracy(id: string, accuracy: BenchAccuracy | null): Promise<CpuBenchRecord | null> {
  const rec = await store.read(id);
  if (!rec) return null;
  const next: CpuBenchRecord = { ...rec };
  if (accuracy) next.accuracy = accuracy;
  else delete next.accuracy;
  await store.save(next);
  return next;
}

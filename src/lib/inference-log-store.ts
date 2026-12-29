/**
 * Append-only log of chat inference requests + aggregate stats for the Dashboard.
 * Every reply the chat BFF finishes (and every failed request) is appended as one
 * JSON line to `$RANTAI_DATA_DIR/inference-log.jsonl`; the Dashboard reads back
 * real usage analytics (request count, latency, tok/s, tokens, error rate) —
 * replacing the previously-absent/zeroed usage numbers with honest data.
 *
 * JSONL + append means logging never does a read-modify-write. Stats aggregate
 * over the most recent MAX_READ events (the file grows unbounded otherwise — fine
 * for local self-host; a rotation could be added later).
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DEMO_MODE } from "@/lib/demo";
import { demoInferenceEvents, demoInferenceStats } from "@/lib/demo/traces";

const DATA_DIR = process.env.RANTAI_DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), ".rantai-data");
const FILE = path.join(/*turbopackIgnore: true*/ DATA_DIR, "inference-log.jsonl");
const MAX_READ = 5000;
const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB

let appendsSinceCheck = 0;

function maxFileBytes(): number {
  const raw = Number(process.env.RANTAI_INFERENCE_LOG_MAX_BYTES);
  return Number.isFinite(raw) && raw >= 256 ? Math.floor(raw) : DEFAULT_MAX_FILE_BYTES;
}

/** Trim the JSONL log atomically to the newest `keep` lines when file size exceeds the cap. */
export async function maybeRotateInferenceLog(keep = MAX_READ): Promise<boolean> {
  if (DEMO_MODE) return false;
  try {
    const st = await fs.stat(/*turbopackIgnore: true*/ FILE);
    if (st.size <= maxFileBytes()) return false;
    const raw = await fs.readFile(/*turbopackIgnore: true*/ FILE, "utf8");
    const kept = raw.split("\n").filter(Boolean).slice(-Math.max(1, keep));
    const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(/*turbopackIgnore: true*/ tmp, kept.length ? `${kept.join("\n")}\n` : "", "utf8");
    await fs.rename(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ FILE);
    return true;
  } catch {
    return false;
  }
}

export type InferenceEvent = {
  ts: number;
  model: string;
  /** Which engine served it ("ollama" | "vllm" | "sglang" | "gateway"). Optional: older log lines
   *  (written before per-request tracing) simply omit it. */
  engine?: string;
  status: "ok" | "error";
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  tokS: number;
  ttftMs: number;
  totalMs: number;
  finishReason: string;
};

/** Append one inference event (fire-and-forget — never blocks/faults the chat). */
export async function logInference(ev: InferenceEvent): Promise<void> {
  if (DEMO_MODE) return; // no filesystem on Vercel; the demo log is static fixtures
  try {
    await fs.mkdir(/*turbopackIgnore: true*/ DATA_DIR, { recursive: true });
    await fs.appendFile(/*turbopackIgnore: true*/ FILE, `${JSON.stringify(ev)}\n`, "utf8");
    appendsSinceCheck++;
    if (appendsSinceCheck >= 64) {
      appendsSinceCheck = 0;
      await maybeRotateInferenceLog();
    }
  } catch (err) {
    console.error("[inference-log] append failed:", err);
  }
}

async function readEvents(): Promise<InferenceEvent[]> {
  let raw: string;
  try {
    raw = await fs.readFile(/*turbopackIgnore: true*/ FILE, "utf8");
  } catch {
    return [];
  }
  const out: InferenceEvent[] = [];
  for (const line of raw.split("\n").filter(Boolean).slice(-MAX_READ)) {
    try {
      const e = JSON.parse(line) as InferenceEvent;
      if (e && typeof e === "object" && typeof e.ts === "number") out.push(e);
    } catch {
      /* skip a corrupt line rather than fail the whole read */
    }
  }
  return out;
}

/**
 * Recent individual request events, newest-first, for the per-request Traces
 * view (the Dashboard only ever sees the aggregate from `getInferenceStats`).
 * Reads the same log; capped by the store's MAX_READ window.
 */
export async function readRecentEvents(limit = 200): Promise<InferenceEvent[]> {
  if (DEMO_MODE) return demoInferenceEvents().slice(0, Math.max(1, limit));
  const events = await readEvents();
  return events.slice(-Math.max(1, limit)).reverse();
}

export type InferenceStats = {
  total: number;
  errors: number;
  errorRate: number;
  last24h: number;
  totalTokens: number;
  avgTtftMs: number;
  avgTotalMs: number;
  avgTokS: number;
  byModel: Array<{ model: string; count: number }>;
};

function avg(nums: number[]): number {
  return nums.length ? Math.round(nums.reduce((s, n) => s + n, 0) / nums.length) : 0;
}

export async function getInferenceStats(): Promise<InferenceStats> {
  if (DEMO_MODE) return demoInferenceStats();
  const events = await readEvents();
  const ok = events.filter((e) => e.status === "ok");
  const errors = events.length - ok.length;
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;

  const tokS = ok.map((e) => e.tokS || 0).filter((n) => n > 0);
  const byModel = new Map<string, number>();
  for (const e of events) byModel.set(e.model || "—", (byModel.get(e.model || "—") ?? 0) + 1);

  return {
    total: events.length,
    errors,
    errorRate: events.length ? errors / events.length : 0,
    last24h: events.filter((e) => e.ts >= dayAgo).length,
    totalTokens: ok.reduce((s, e) => s + (e.tokens || 0), 0),
    avgTtftMs: avg(ok.map((e) => e.ttftMs || 0).filter((n) => n > 0)),
    avgTotalMs: avg(ok.map((e) => e.totalMs || 0)),
    avgTokS: tokS.length ? Math.round((tokS.reduce((s, n) => s + n, 0) / tokS.length) * 10) / 10 : 0,
    byModel: [...byModel.entries()]
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
  };
}

/**
 * Unified Benchmark Leaderboard builder combining real accuracy evaluations
 * (LM-Eval, Grounding) and CPU/serving speed runs with strict comparability
 * provenance flags (coverage, stderr, error count, dtype/quant, engine).
 */
import type { CpuBenchRecord } from "@/lib/cpu-bench-store";
import type { EvalRunSummary } from "@/lib/eval-run-store";
import type { EvalJob } from "@/lib/evals";
import type { InferenceEvent } from "@/lib/inference-log-store";

export type LeaderboardSource = "lm-eval" | "cpu-bench" | "grounding";

export type LeaderboardEntry = {
  id: string;
  source: LeaderboardSource;
  model: string;
  suite: string;
  engine: string | null;
  dtypeOrQuant: string | null;
  primaryMetricLabel: string;
  /** Score normalized to 0..100 when available, null when unmeasured ("—"). */
  primaryScore: number | null;
  /** Standard error normalized to 0..100 when reported, null otherwise. */
  stderr: number | null;
  /** 0..1 coverage ratio when known. */
  coverage: number | null;
  samples: number | null;
  decodeTokS: number | null;
  ttftMs: number | null;
  peakRamBytes: number | null;
  errorCount: number;
  timestamp: number;
  comparabilityFlags: string[];
};

function normPct(v: number | undefined | null): number | null {
  if (v === undefined || v === null || !Number.isFinite(v)) return null;
  const pct = v <= 1 ? v * 100 : v;
  return Math.round(pct * 100) / 100;
}

function parseTs(raw: string | undefined): number {
  if (!raw) return 0;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}

export function buildUnifiedLeaderboard(input: {
  evalJobs: EvalJob[];
  cpuBenches: Array<Partial<CpuBenchRecord> & { id: string; status: string }>;
  groundingRuns: EvalRunSummary[];
  inferenceEvents: InferenceEvent[];
}): LeaderboardEntry[] {
  // Compute observed serving speed per model (only positive ok samples) for optional cross-reference.
  const speedByModel = new Map<string, { tokS: number[]; ttft: number[] }>();
  for (const e of input.inferenceEvents) {
    if (e.status !== "ok") continue;
    const key = e.model.toLowerCase();
    const bucket = speedByModel.get(key) ?? { tokS: [], ttft: [] };
    if (e.tokS > 0) bucket.tokS.push(e.tokS);
    if (e.ttftMs > 0) bucket.ttft.push(e.ttftMs);
    speedByModel.set(key, bucket);
  }
  const observedSpeed = (model: string): { tokS: number | null; ttft: number | null } => {
    const b = speedByModel.get(model.toLowerCase());
    if (!b) return { tokS: null, ttft: null };
    const tokS = b.tokS.length
      ? Math.round((b.tokS.reduce((s, n) => s + n, 0) / b.tokS.length) * 10) / 10
      : null;
    const ttft = b.ttft.length
      ? Math.round(b.ttft.reduce((s, n) => s + n, 0) / b.ttft.length)
      : null;
    return { tokS, ttft };
  };

  const entries: LeaderboardEntry[] = [];

  // 1. LM-Eval completed runs
  for (const job of input.evalJobs) {
    if (job.status.toUpperCase() !== "COMPLETED" && !job.scores.length) continue;
    const primary = job.scores[0];
    const flags: string[] = [];
    if (job.coverage !== undefined && job.coverage < 0.999) {
      flags.push(`Partial coverage (${Math.round(job.coverage * 100)}%)`);
    }
    if (!primary || primary.stderr === undefined) flags.push("No stderr reported");
    if (!job.dtype) flags.push("Unspecified dtype");

    const model = job.model || job.name;
    const obs = observedSpeed(model);
    entries.push({
      id: `lm:${job.id}`,
      source: "lm-eval",
      model,
      suite: job.benchmark || "lm-eval",
      engine: "lm-eval (HF)",
      dtypeOrQuant: job.dtype ?? null,
      primaryMetricLabel: primary?.type || "accuracy",
      primaryScore: primary ? normPct(primary.score) : null,
      stderr: primary?.stderr !== undefined ? normPct(primary.stderr) : null,
      coverage: job.coverage ?? null,
      samples: job.samples ?? null,
      decodeTokS: obs.tokS,
      ttftMs: obs.ttft,
      peakRamBytes: null,
      errorCount: 0,
      timestamp: parseTs(job.finishedAt) || parseTs(job.startedAt),
      comparabilityFlags: flags,
    });
  }

  // 2. Peregrine CPU benchmark runs
  for (const rec of input.cpuBenches) {
    if (rec.status !== "done" || !rec.result || !rec.model) continue;
    const flags: string[] = [];
    if (rec.result.threads) flags.push(`${rec.result.threads} threads`);
    if (rec.result.simdTier) flags.push(rec.result.simdTier);
    if (!rec.accuracy) flags.push("Speed only (no accuracy link)");

    const linkedScore = rec.accuracy ? normPct(rec.accuracy.cpuScore) : null;
    const ttftVal = rec.result.ttftMsApprox;
    const ramVal = rec.result.peakRamBytes;
    entries.push({
      id: `cpu:${rec.id}`,
      source: "cpu-bench",
      model: rec.model.label || rec.model.file,
      suite: rec.accuracy
        ? `${rec.accuracy.kind} (${rec.accuracy.dataset}) + CPU`
        : `CPU (${rec.machine?.kind ?? "box"})`,
      engine: "peregrine",
      dtypeOrQuant: rec.model.quant || null,
      primaryMetricLabel: rec.accuracy ? rec.accuracy.metric : "decode tok/s",
      primaryScore: linkedScore,
      stderr: null,
      coverage: null,
      samples: rec.result.tokens || null,
      decodeTokS: rec.result.decodeTokS > 0 ? Math.round(rec.result.decodeTokS * 10) / 10 : null,
      ttftMs: ttftVal !== null && ttftVal > 0 ? Math.round(ttftVal) : null,
      peakRamBytes: ramVal !== null && ramVal > 0 ? ramVal : null,
      errorCount: 0,
      timestamp: rec.createdAt ?? rec.updatedAt ?? 0,
      comparabilityFlags: flags,
    });
  }

  // 3. Grounding eval runs
  for (const run of input.groundingRuns) {
    if (run.status !== "done" || !run.report) continue;
    const flags: string[] = [];
    if (run.errorCount > 0) flags.push(`${run.errorCount} request error(s)`);
    const cov = run.total > 0 ? run.completed / run.total : null;
    if (cov !== null && cov < 0.999) flags.push(`Partial coverage (${Math.round(cov * 100)}%)`);
    const obs = observedSpeed(run.model);
    const combined = (run.report.refusalAccuracy + run.report.citationAccuracy) / 2;

    entries.push({
      id: `grd:${run.id}`,
      source: "grounding",
      model: run.model,
      suite: "Grounding (refusal + citation)",
      engine: run.engine || "ollama",
      dtypeOrQuant: null,
      primaryMetricLabel: "avg refusal+citation",
      primaryScore: normPct(combined),
      stderr: null,
      coverage: cov,
      samples: run.completed || null,
      decodeTokS: obs.tokS,
      ttftMs: obs.ttft,
      peakRamBytes: null,
      errorCount: run.errorCount,
      timestamp: run.updatedAt || run.createdAt,
      comparabilityFlags: flags,
    });
  }

  return entries.sort((a, b) => b.timestamp - a.timestamp);
}

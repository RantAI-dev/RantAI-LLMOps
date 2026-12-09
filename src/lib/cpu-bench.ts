/**
 * CPU benchmark of a GGUF on Peregrine: the shapes shared by the deployer (which runs `peregrine bench --json`
 * in a throwaway container), the BFF routes that keep the results, and the UI. Pure: no Docker, no fs.
 */
import type { ClassEvalRun } from "@/lib/classification-eval-store";
import type { EvalRun } from "@/lib/eval-run-store";
import { quantFromFile } from "@/lib/gguf-quant";

export const BENCH_LIMITS = {
  threads: { min: 1, max: 64 },
  promptTokens: { min: 32, max: 4096, default: 512 },
  tokens: { min: 16, max: 512, default: 128 },
} as const;

export type BenchPhase = "idle" | "downloading" | "copying" | "running" | "done" | "failed";
export type BenchSource = "hf" | "finetune" | "served";

/** What `peregrine bench --json` printed, in the units the UI shows. */
export type ParsedBench = {
  prefillTokS: number;
  decodeTokS: number;
  /** `prefill_s` in ms: the prompt plus one decode step. Shown as "≈" because it is not a measured first token. */
  ttftMsApprox: number | null;
  simdTier: string | null;
  threads: number | null;
  promptTokens: number | null;
  tokens: number | null;
  bytesPerToken: number | null;
  /** The `model` path the run printed (the file name is the useful part). */
  model: string | null;
};

/** A finished benchmark, as the deployer reports it. */
export type BenchRunResult = {
  prefillTokS: number;
  decodeTokS: number;
  ttftMsApprox: number | null;
  /**
   * Highest container memory minus inactive file cache. NOT stable between runs: the model is mmap'd and its
   * page cache is charged to whichever cgroup touched it first, so the same model reads ~1.3 GB cold and ~160 MB
   * warm. Kept for the record; use `ramNeededBytes` to size a machine.
   */
  peakRamBytes: number | null;
  /** Highest anonymous memory of the bench container (KV cache, buffers: working memory), or null when not sampled. */
  peakAnonBytes: number | null;
  /** RAM to size a machine by: the weights file (must be resident) plus `peakAnonBytes`. Null when either is unknown. */
  ramNeededBytes: number | null;
  fileBytes: number | null;
  file: string;
  quant: string | null;
  simdTier: string | null;
  threads: number | null;
  promptTokens: number;
  tokens: number;
  image: string;
  startedAt: string;
  finishedAt: string;
};

export type PeregrineBenchStatus = {
  phase: BenchPhase;
  message: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  target: {
    source: BenchSource;
    /** Display name: the HF repo, the fine-tune tag, or the alias Peregrine serves. */
    label: string;
    hfRepo: string | null;
    fineTuneTag: string | null;
    file: string;
    quant: string | null;
    fileBytes: number | null;
    threads: number;
    promptTokens: number;
    tokens: number;
    estimatedRamBytes: number;
  } | null;
  result: BenchRunResult | null;
};

export class BenchParseError extends Error {}

const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Every top-level `{...}` span in `text` that parses as JSON (string-aware brace matching), in order. */
function* jsonObjects(text: string): Generator<unknown> {
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("{", i);
    if (start === -1) return;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let j = start; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        end = j;
        break;
      }
    }
    if (end === -1) {
      i = start + 1; // an unclosed "{" (a log line): a result may still follow it
      continue;
    }
    try {
      yield JSON.parse(text.slice(start, end + 1));
      i = end + 1;
    } catch {
      i = start + 1; // a stray "{" in a log line: look again from the next character
    }
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * The result object out of `peregrine bench --json` output. The JSON is pretty-printed over many lines and the
 * container's log can have lines before and after it (tuning-profile notes go to stderr), so this takes the last
 * object that has both throughput numbers and ignores the rest. Throws BenchParseError when there is none.
 */
export function parseBenchOutput(text: string): ParsedBench {
  const clean = text.replace(ANSI_RE, "").replace(/\r/g, "");
  let found: Record<string, unknown> | null = null;
  for (const obj of jsonObjects(clean)) {
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const o = obj as Record<string, unknown>;
      if (num(o.prefill_tok_s) !== null && num(o.decode_tok_s) !== null) found = o;
    }
  }
  if (!found) throw new BenchParseError("The output has no `peregrine bench --json` result (prefill_tok_s and decode_tok_s are missing).");
  const prefillTokS = num(found.prefill_tok_s) as number;
  const decodeTokS = num(found.decode_tok_s) as number;
  if (prefillTokS <= 0 || decodeTokS <= 0) {
    throw new BenchParseError("The benchmark reported a zero or negative speed, so it did not measure anything.");
  }
  const prefillS = num(found.prefill_s);
  const config = found.config && typeof found.config === "object" ? (found.config as Record<string, unknown>) : {};
  return {
    prefillTokS,
    decodeTokS,
    ttftMsApprox: prefillS !== null && prefillS >= 0 ? Math.round(prefillS * 1000 * 10) / 10 : null,
    simdTier: typeof found.simd_tier === "string" && found.simd_tier ? found.simd_tier : null,
    threads: num(config.threads),
    promptTokens: num(found.prompt_tokens),
    tokens: num(found.tokens),
    bytesPerToken: num(found.bytes_per_token),
    model: typeof found.model === "string" && found.model ? found.model : null,
  };
}

/** Peak memory from one `docker stats` sample: usage minus the inactive file cache (cgroup v2, else v1's name for it). */
export function memoryFromStats(sample: unknown): number | null {
  const m = (sample as { memory_stats?: { usage?: unknown; stats?: Record<string, unknown> } } | null)?.memory_stats;
  const usage = num(m?.usage);
  if (usage === null || usage <= 0) return null;
  const inactive = num(m?.stats?.inactive_file) ?? num(m?.stats?.total_inactive_file) ?? 0;
  return Math.max(0, usage - inactive);
}

/**
 * Anonymous memory of one `docker stats` sample: heap, KV cache and buffers, never file-backed pages (the mmap'd
 * weights). cgroup v2 calls it `anon`, v1 `total_rss`/`rss`. Null when the sample has none of them.
 */
export function anonFromStats(sample: unknown): number | null {
  const stats = (sample as { memory_stats?: { stats?: Record<string, unknown> } } | null)?.memory_stats?.stats;
  const v = num(stats?.anon) ?? num(stats?.total_rss) ?? num(stats?.rss);
  return v !== null && v > 0 ? v : null;
}

/** RAM an edge machine needs for a model: the weights stay resident (file size) plus the working memory. */
export function ramNeededBytes(fileBytes: number | null | undefined, peakAnonBytes: number | null | undefined): number | null {
  const f = num(fileBytes);
  const a = num(peakAnonBytes);
  return f !== null && f > 0 && a !== null && a > 0 ? f + a : null;
}

/** File name of a `model` path as bench prints it (`/home/nonroot/models/x.gguf` -> `x.gguf`). */
export function benchModelFile(model: string | null): string | null {
  if (!model) return null;
  const f = model.split(/[\\/]/).pop() ?? "";
  return f || null;
}

// ── stored records ──────────────────────────────────────────────────────────

export type BenchMachine = { kind: "box" } | { kind: "edge"; machineId: string; name: string };

export type BenchAccuracy = {
  kind: "classification" | "grounding";
  /** What the two runs were scored on: the number of rows and a short fingerprint of their questions. */
  dataset: string;
  cpuRunId: string;
  refRunId: string;
  /** 0..1 */
  cpuScore: number;
  refScore: number;
  metric: string;
};

export type CpuBenchRecordBody = {
  createdAt: number;
  machine: BenchMachine;
  model: {
    label: string;
    source: BenchSource | "pasted";
    hfRepo?: string;
    file: string;
    quant: string | null;
    fineTuneTag?: string;
    fileBytes: number | null;
  };
  result: {
    prefillTokS: number;
    decodeTokS: number;
    ttftMsApprox: number | null;
    /** Legacy measured container memory (page cache dependent). Pasted results have none. */
    peakRamBytes: number | null;
    /** Working memory and the RAM estimate; absent on results stored before v0.59.1 and on pasted ones. */
    peakAnonBytes?: number | null;
    ramNeededBytes?: number | null;
    simdTier: string | null;
    threads: number | null;
    promptTokens: number;
    tokens: number;
  };
  accuracy?: BenchAccuracy;
};

/** The quant of a stored file name, `null` when it carries none (a fine-tune export is `<tag>.<quant>.gguf`). */
export function quantOfFile(file: string): string | null {
  if (!/\.gguf$/i.test(file)) return null;
  const q = quantFromFile(file);
  return /^(?:IQ|Q)\d|^(?:F16|F32|BF16)$/.test(q) ? q : null;
}

/** Rows of a model's benchmarks that sit together: one model (repo or fine-tune), many quants. */
export function benchGroupKey(r: Pick<CpuBenchRecordBody, "model">): string {
  return r.model.hfRepo ?? r.model.fineTuneTag ?? r.model.label;
}

// ── accuracy link ───────────────────────────────────────────────────────────

export type AccuracyLinkResult = { ok: true; accuracy: BenchAccuracy } | { ok: false; status: number; error: string };

/** A short fingerprint of an eval set from the questions the run asked (order does not matter). */
export function datasetFingerprint(instructions: string[]): string {
  const sorted = [...instructions].sort();
  // FNV-1a over the joined text: a fingerprint to compare two runs, not a security hash.
  let h = 0x811c9dc5;
  const text = sorted.join("\u0000");
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${instructions.length} rows · ${h.toString(16).padStart(8, "0")}`;
}

type RunLike = Pick<ClassEvalRun, "id" | "status" | "engine" | "report" | "cases"> | Pick<EvalRun, "id" | "status" | "engine" | "report" | "cases">;

/**
 * Check that two finished eval runs can be compared and build the stored link. The eval stores do not keep a
 * dataset name, so "same dataset" is judged by what was asked: both runs must have asked the same questions.
 * The CPU run must have been served by Peregrine; the reference may be any engine (typically a GPU one).
 */
export function buildAccuracyLink(kind: "classification" | "grounding", cpuRun: RunLike, refRun: RunLike): AccuracyLinkResult {
  const fail = (status: number, error: string): AccuracyLinkResult => ({ ok: false, status, error });
  if (cpuRun.id === refRun.id) return fail(400, "Pick two different runs: one on the CPU and one reference run.");
  for (const [name, run] of [["CPU", cpuRun], ["Reference", refRun]] as const) {
    if (run.status !== "done" || !run.report || !run.cases?.length) {
      return fail(409, `The ${name} run has not finished (or has no scored rows). Pick a finished run.`);
    }
  }
  if (cpuRun.engine !== "peregrine") {
    return fail(422, "The CPU run was not served by Peregrine. Run that eval with the Peregrine engine selected.");
  }
  const cpuSet = datasetFingerprint((cpuRun.cases ?? []).map((c) => c.instruction));
  const refSet = datasetFingerprint((refRun.cases ?? []).map((c) => c.instruction));
  if (cpuSet !== refSet) {
    return fail(422, `The two runs were scored on different data (${cpuSet} against ${refSet}). Run both on the same eval set.`);
  }
  if (kind === "classification") {
    const cpu = (cpuRun.report as { accuracy: number }).accuracy;
    const ref = (refRun.report as { accuracy: number }).accuracy;
    return { ok: true, accuracy: { kind, dataset: cpuSet, cpuRunId: cpuRun.id, refRunId: refRun.id, cpuScore: cpu, refScore: ref, metric: "Accuracy" } };
  }
  const cpu = (cpuRun.report as { refusalAccuracy: number }).refusalAccuracy;
  const ref = (refRun.report as { refusalAccuracy: number }).refusalAccuracy;
  return { ok: true, accuracy: { kind, dataset: cpuSet, cpuRunId: cpuRun.id, refRunId: refRun.id, cpuScore: cpu, refScore: ref, metric: "Refused correctly" } };
}

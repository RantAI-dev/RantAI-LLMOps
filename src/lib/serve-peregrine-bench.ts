/**
 * CPU benchmark of a GGUF with Peregrine (runs inside `rantai-deployer`, which holds the Docker socket).
 *
 * `peregrine bench -m <file> --json` runs in a throwaway container from the same image Peregrine serves from:
 * the model volume is mounted read-only, the container has no network, and its CPU and memory are capped, so
 * the run cannot touch the serving Peregrine's files or reach anything. The bench prints throughput but not
 * memory, so it is sampled from `docker stats` while the container lives. The model is mmap'd, so its page
 * cache is charged to whichever cgroup touched it first: the container's total usage swings from ~1.3 GB (cold)
 * to ~160 MB (file already cached by Peregrine or an earlier run) for the same model. Only the anonymous memory
 * (KV cache, buffers) is stable, so that is what is reported, and the RAM an edge machine needs is estimated as
 * the weights file plus that working memory.
 *
 * Flow (same shape as the Peregrine deploy):
 *   1. `parsePeregrineBenchRequest` validates; the single-operation mutex (`acquireEngineOp`) is taken so a
 *      benchmark never overlaps a deploy/start/stop; the file is resolved (HF cache, fine-tune export on the TL
 *      volume, or what Peregrine serves now) and the RAM/disk/CPU guardrails are checked synchronously (409).
 *   2. A background task fetches/copies the file when needed, runs the bench container, samples its memory,
 *      parses the JSON out of its log and removes the container (always). Status is polled.
 *
 * A running Peregrine keeps serving during a bench and competes for the CPU: the numbers are lower while it
 * handles traffic. The UI says so; nothing is stopped automatically.
 */
import {
  dockerAvailable,
  dockerCreate,
  dockerInspect,
  dockerInspectImage,
  dockerLogs,
  dockerPull,
  dockerRemove,
  dockerStart,
  dockerStats,
  dockerWait,
} from "@/lib/docker-client";
import {
  BENCH_LIMITS,
  BenchParseError,
  anonFromStats,
  memoryFromStats,
  parseBenchOutput,
  ramNeededBytes,
  quantOfFile,
  type BenchSource,
  type PeregrineBenchStatus,
} from "@/lib/cpu-bench";
import { acquireEngineOp, DeployerError, getHostCapacity, managedContainerName, releaseEngineOp } from "@/lib/engine-deployer";
import {
  estimatePeregrineMemoryBytes,
  formatGiB,
  GIB,
  pickPeregrineImage,
  type GuardrailViolation,
  type HostCapacity,
} from "@/lib/engine-deployer-types";
import { isExportQuant, isFineTuneTag, type ExportQuant } from "@/lib/export-names";
import {
  copyFineTuneIntoVolume,
  DEFAULT_TL_VOLUME,
  DEFAULT_VOLUME,
  fetchGgufIntoVolume,
  HF_FILE_RE,
  HF_REPO_RE,
  LOCAL_FILE_RE,
  MODEL_STAT_SCRIPT,
  parsePeregrineCmd,
  probeFineTuneExport,
  resolveHfFileSize,
  runHelperContainer,
} from "@/lib/serve-peregrine-deployer";

const BENCH_CONTAINER = "rantai-peregrine-bench";
const STAT_CONTAINER = "rantai-peregrine-stat-ui";
/** A benchmark that has not ended by now is stuck (a 4096-token prompt on a big model takes a few minutes). */
const BENCH_TIMEOUT_MS = 20 * 60_000;
const STATS_POLL_MS = 500;
/** Where the model volume sits in the bench container, the same place Peregrine's own container sees it. */
const HOME = "/home/nonroot";
const PEREGRINE_BIN = "/usr/local/bin/peregrine";

export type ParsedBenchRequest = {
  source: BenchSource;
  hfRepo: string;
  hfFile: string;
  hfToken: string | null;
  fileSizeBytes: number | null;
  fineTuneTag: string | null;
  quant: ExportQuant | null;
  /** null: the Peregrine thread count now (or 6), capped at the CPU guardrail. */
  threads: number | null;
  promptTokens: number;
  tokens: number;
};

function intInRange(raw: unknown, def: number, min: number, max: number, name: string): number {
  const v = raw === undefined || raw === null ? def : Number(raw);
  if (!Number.isInteger(v) || v < min || v > max) throw new DeployerError(`${name} must be a whole number from ${min} to ${max}`, 400);
  return v;
}

/** Validate and normalize a benchmark request body (see the type for the three sources). */
export function parsePeregrineBenchRequest(raw: unknown): ParsedBenchRequest {
  if (!raw || typeof raw !== "object") throw new DeployerError("Request body must be a JSON object", 400);
  const b = raw as Record<string, unknown>;
  const source = b.source;
  if (source !== "hf" && source !== "finetune" && source !== "served") {
    throw new DeployerError("source must be hf, finetune or served", 400);
  }
  let hfRepo = "";
  let hfFile = "";
  let fineTuneTag: string | null = null;
  let quant: ExportQuant | null = null;
  if (source === "hf") {
    hfRepo = typeof b.hfRepo === "string" ? b.hfRepo.trim() : "";
    hfFile = typeof b.hfFile === "string" ? b.hfFile.trim() : "";
    if (!HF_REPO_RE.test(hfRepo)) throw new DeployerError("hfRepo must be a valid Hugging Face repo id (owner/name)", 400);
    if (!HF_FILE_RE.test(hfFile) || hfFile.includes("..") || hfFile.startsWith("/")) {
      throw new DeployerError("hfFile must be a safe relative .gguf file path", 400);
    }
    if (!LOCAL_FILE_RE.test(hfFile.split("/").pop() ?? "")) {
      throw new DeployerError("hfFile basename must contain only letters, digits, dots, underscores, or hyphens", 400);
    }
  } else if (source === "finetune") {
    const tag = typeof b.fineTuneTag === "string" ? b.fineTuneTag.trim() : "";
    if (!isFineTuneTag(tag)) throw new DeployerError("fineTuneTag must be an export tag like rantai-<name>-<job>", 400);
    if (!isExportQuant(b.quant)) throw new DeployerError("quant must be one of q8_0, f16, bf16, q4_k_m, q5_k_m", 400);
    fineTuneTag = tag;
    quant = b.quant;
  }
  const rawSize = b.fileSizeBytes === undefined || b.fileSizeBytes === null ? null : Number(b.fileSizeBytes);
  if (rawSize !== null && (!Number.isFinite(rawSize) || rawSize <= 0)) {
    throw new DeployerError("fileSizeBytes must be a positive number when provided", 400);
  }
  return {
    source,
    hfRepo,
    hfFile,
    hfToken: typeof b.hfToken === "string" && b.hfToken.trim() ? b.hfToken.trim() : null,
    fileSizeBytes: rawSize,
    fineTuneTag,
    quant,
    threads: b.threads === undefined || b.threads === null ? null : intInRange(b.threads, 0, BENCH_LIMITS.threads.min, BENCH_LIMITS.threads.max, "threads"),
    promptTokens: intInRange(b.promptTokens, BENCH_LIMITS.promptTokens.default, BENCH_LIMITS.promptTokens.min, BENCH_LIMITS.promptTokens.max, "promptTokens"),
    tokens: intInRange(b.tokens, BENCH_LIMITS.tokens.default, BENCH_LIMITS.tokens.min, BENCH_LIMITS.tokens.max, "tokens"),
  };
}

/** Hard guardrails before a benchmark: CPU cap, RAM above the buffer, and disk when a download is still needed. */
export function evaluatePeregrineBenchGuardrails(
  capacity: HostCapacity,
  req: { threads: number; promptTokens: number; tokens: number },
  fileSizeBytes: number,
  needsDownload: boolean
): { estimatedRamBytes: number; violations: GuardrailViolation[] } {
  const violations: GuardrailViolation[] = [];
  // One request at a time, and the context is only the benchmark's own prompt plus what it generates.
  const estimatedRamBytes = estimatePeregrineMemoryBytes(fileSizeBytes, req.promptTokens + req.tokens, 1);
  if (req.threads > capacity.guardrails.maxPeregrineCpus) {
    violations.push({
      code: "cpu_cap_exceeded",
      message: `Requested ${req.threads} CPU threads exceeds the ${capacity.guardrails.maxPeregrineCpus}-core Peregrine guardrail.`,
    });
  }
  // The serving Peregrine keeps its memory during a benchmark: nothing is freed, unlike a model switch.
  const allocatable = Math.max(0, capacity.memory.availableBytes - capacity.memory.reservedBufferBytes);
  if (capacity.memory.availableBytes - estimatedRamBytes < capacity.memory.reservedBufferBytes) {
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: this benchmark needs ~${formatGiB(estimatedRamBytes)}, but only ${formatGiB(allocatable)} is allocatable above the mandatory ${capacity.guardrails.minFreeMemoryGiB} GiB buffer. Pick a smaller quant or stop another engine.`,
    });
  }
  if (needsDownload && capacity.disk.freeBytes > 0 && capacity.disk.freeBytes - fileSizeBytes < capacity.disk.minFreeBytes) {
    violations.push({
      code: "disk_low",
      message: `Insufficient host disk space: downloading ${formatGiB(fileSizeBytes)} leaves ${formatGiB(Math.max(0, capacity.disk.freeBytes - fileSizeBytes))}, below the ${capacity.guardrails.minFreeDiskGiB} GiB minimum guardrail.`,
    });
  }
  return { estimatedRamBytes, violations };
}

// ── state ───────────────────────────────────────────────────────────────────

const IDLE: PeregrineBenchStatus = { phase: "idle", message: null, error: null, startedAt: null, finishedAt: null, target: null, result: null };
let state: PeregrineBenchStatus = IDLE;

export function _resetPeregrineBenchForTest() {
  state = IDLE;
}

export function getPeregrineBenchStatus(): PeregrineBenchStatus {
  return state;
}

// ── helpers ─────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Printable tail of a container log, on one line (Docker frame bytes and newlines removed). */
function logTail(text: string, n = 240): string {
  return text.replace(/[\x00-\x1f]+/g, " ").trim().slice(-n);
}

/** Size of a file already on the model volume, or null when it is not there. */
async function statModelFile(volume: string, localFile: string): Promise<number | null> {
  const { code, logs } = await runHelperContainer(
    `${STAT_CONTAINER}-${Date.now().toString(36)}`,
    MODEL_STAT_SCRIPT,
    [`LOCAL_FILE=${localFile}`],
    [`${volume}:${HOME}:ro`],
    60_000
  );
  if (code !== 0) return null;
  const m = /SIZE (\d+)/.exec(logs);
  const n = m ? Number(m[1]) : 0;
  return n > 0 ? n : null;
}

type Plan = {
  req: ParsedBenchRequest;
  threads: number;
  image: string;
  volume: string;
  /** File name on the model volume, under models/. */
  localFile: string;
  /** The exported file's name on the TL volume (finetune only). */
  sourceFile: string | null;
  /** The file has to be downloaded/copied before the bench (it is not on the volume yet / may be stale). */
  fetchFirst: boolean;
  fileBytes: number | null;
  quant: string | null;
  estimatedRamBytes: number;
  label: string;
};

/** Run the bench container and return its stdout JSON text, the exit code and the sampled peak memory. */
async function runBenchContainer(
  plan: Plan,
  opts: { pollMs?: number } = {}
): Promise<{ code: number; logs: string; peakRamBytes: number | null; peakAnonBytes: number | null }> {
  const pollMs = opts.pollMs ?? STATS_POLL_MS;
  await dockerRemove(BENCH_CONTAINER).catch(() => {});
  const memLimit = Math.ceil(plan.estimatedRamBytes + 2 * GIB);
  const cfg = {
    Image: plan.image,
    // The image's entrypoint is `peregrine serve`: run the binary itself so `bench` is the subcommand.
    Entrypoint: [PEREGRINE_BIN],
    Cmd: [
      "bench",
      "-m",
      `${HOME}/models/${plan.localFile}`,
      "--json",
      "--threads",
      String(plan.threads),
      "--prompt-tokens",
      String(plan.req.promptTokens),
      "--tokens",
      String(plan.req.tokens),
    ],
    User: "65532:65532",
    // A TTY keeps stdout and stderr unframed in the log (no 8-byte Docker headers inside the JSON).
    Tty: true,
    NetworkDisabled: true,
    HostConfig: {
      Binds: [`${plan.volume}:${HOME}:ro`],
      NetworkMode: "none",
      NanoCpus: plan.threads * 1_000_000_000,
      Memory: memLimit,
      MemorySwap: memLimit,
      RestartPolicy: { Name: "no" },
    },
  };
  try {
    let created = await dockerCreate(BENCH_CONTAINER, cfg);
    if (created.status === 404) {
      await dockerPull(plan.image);
      created = await dockerCreate(BENCH_CONTAINER, cfg);
    }
    if (created.status >= 400) throw new Error(`Could not create the benchmark container (Docker ${created.status})`);
    const started = await dockerStart(BENCH_CONTAINER);
    if (started.status >= 400) throw new Error(`Could not start the benchmark container (Docker ${started.status})`);

    let peak: number | null = null;
    let peakAnon: number | null = null;
    let finished = false;
    const waiting = dockerWait(BENCH_CONTAINER, BENCH_TIMEOUT_MS).finally(() => {
      finished = true;
    });
    const settled = waiting.then(
      () => undefined,
      () => undefined
    );
    while (!finished) {
      try {
        const sample = await dockerStats(BENCH_CONTAINER);
        const used = sample.status === 200 ? memoryFromStats(sample.json) : null;
        if (used !== null && (peak === null || used > peak)) peak = used;
        const anon = sample.status === 200 ? anonFromStats(sample.json) : null;
        if (anon !== null && (peakAnon === null || anon > peakAnon)) peakAnon = anon;
      } catch {
        /* a missed sample is not a failure */
      }
      if (finished) break;
      await Promise.race([sleep(pollMs), settled]);
    }
    const waited = await waiting;
    const code = (waited.json as { StatusCode?: number } | null)?.StatusCode ?? 1;
    const logs = await dockerLogs(BENCH_CONTAINER, 400).catch(() => null);
    return { code, logs: logs?.text ?? "", peakRamBytes: peak, peakAnonBytes: peakAnon };
  } finally {
    await dockerRemove(BENCH_CONTAINER).catch(() => {});
  }
}

async function runBenchBackground(plan: Plan): Promise<void> {
  const startedAt = state.startedAt ?? new Date().toISOString();
  try {
    if ((await dockerInspectImage(plan.image)).status !== 200) {
      state = { ...state, phase: plan.req.source === "hf" ? "downloading" : "copying", message: `Pulling ${plan.image} (first time only)…` };
      const pulled = await dockerPull(plan.image);
      if (pulled.status >= 400) throw new Error(`Could not pull ${plan.image} (Docker ${pulled.status})`);
    }
    if (plan.req.source === "hf" && plan.fetchFirst) {
      state = { ...state, phase: "downloading", message: `Downloading ${plan.localFile} from ${plan.req.hfRepo}…` };
      await fetchGgufIntoVolume(
        { hfRepo: plan.req.hfRepo, hfFile: plan.req.hfFile, localFileName: plan.localFile, hfToken: plan.req.hfToken },
        plan.volume
      );
    } else if (plan.req.source === "finetune") {
      state = { ...state, phase: "copying", message: `Copying ${plan.sourceFile} from the fine-tune exports…` };
      await copyFineTuneIntoVolume(
        { fineTuneTag: plan.req.fineTuneTag, sourceFile: plan.sourceFile, localFileName: plan.localFile },
        plan.volume,
        DEFAULT_TL_VOLUME
      );
    }

    state = { ...state, phase: "running", message: `Benchmarking ${plan.localFile} on ${plan.threads} CPU threads…` };
    const { code, logs, peakRamBytes, peakAnonBytes } = await runBenchContainer(plan);
    if (code !== 0) {
      throw new Error(
        code === 137
          ? "The benchmark was killed, most likely out of memory. Pick a smaller quant or fewer prompt tokens."
          : `peregrine bench failed (exit ${code})${logTail(logs) ? `: ${logTail(logs)}` : ""}`
      );
    }
    let parsed;
    try {
      parsed = parseBenchOutput(logs);
    } catch (err) {
      if (err instanceof BenchParseError) throw new Error(`${err.message} Log tail: ${logTail(logs, 160)}`);
      throw err;
    }
    const finishedAt = new Date().toISOString();
    state = {
      ...state,
      phase: "done",
      message: `Benchmark finished: ${parsed.decodeTokS.toFixed(1)} tokens/s decode`,
      error: null,
      finishedAt,
      result: {
        prefillTokS: parsed.prefillTokS,
        decodeTokS: parsed.decodeTokS,
        ttftMsApprox: parsed.ttftMsApprox,
        peakRamBytes,
        peakAnonBytes,
        ramNeededBytes: ramNeededBytes(plan.fileBytes, peakAnonBytes),
        fileBytes: plan.fileBytes,
        file: plan.localFile,
        quant: plan.quant,
        simdTier: parsed.simdTier,
        threads: parsed.threads ?? plan.threads,
        promptTokens: parsed.promptTokens ?? plan.req.promptTokens,
        tokens: parsed.tokens ?? plan.req.tokens,
        image: plan.image,
        startedAt,
        finishedAt,
      },
    };
  } catch (err) {
    state = {
      ...state,
      phase: "failed",
      message: null,
      error: err instanceof Error ? err.message : "The benchmark failed",
      finishedAt: new Date().toISOString(),
      result: null,
    };
  } finally {
    releaseEngineOp();
  }
}

/**
 * Validate, resolve the file and enforce the guardrails synchronously, then run the benchmark in the background
 * (returns the 202 payload). Throws DeployerError: 400 bad request, 404 no such export/served model,
 * 409 guardrail or another operation in progress, 422 not benchmarkable.
 */
export async function startPeregrineBench(raw: unknown): Promise<PeregrineBenchStatus> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  const req = parsePeregrineBenchRequest(raw);
  acquireEngineOp("bench:peregrine");
  try {
    const containerName = managedContainerName("peregrine");
    const existing = await dockerInspect(containerName).catch(() => null);
    const hasExisting = Boolean(existing && existing.status >= 200 && existing.status < 300 && existing.json && typeof existing.json === "object");
    const existingJson = hasExisting
      ? (existing!.json as { Config?: { Image?: string; Cmd?: string[] }; Mounts?: Array<{ Type?: string; Name?: string; Destination?: string }> })
      : null;
    const image = pickPeregrineImage(process.env.PEREGRINE_IMAGE, existingJson?.Config?.Image);
    const homeMount = existingJson?.Mounts?.find((m) => m.Type === "volume" && m.Destination === HOME);
    const volume = homeMount?.Name || DEFAULT_VOLUME;
    const current = parsePeregrineCmd(existingJson?.Config?.Cmd, existingJson?.Config?.Image ?? null);

    let localFile: string;
    let sourceFile: string | null = null;
    let fileBytes: number | null;
    let fetchFirst = false;
    let label: string;
    if (req.source === "served") {
      if (!hasExisting) throw new DeployerError("Peregrine is not deployed on this host, so there is no served model to benchmark.", 404);
      const cmd = existingJson?.Config?.Cmd ?? [];
      const mi = cmd.findIndex((a) => a === "-m" || a === "--model");
      const modelPath = mi >= 0 ? cmd[mi + 1] : undefined;
      const prefix = `${HOME}/models/`;
      if (!modelPath || !modelPath.startsWith(prefix) || !LOCAL_FILE_RE.test(modelPath.slice(prefix.length))) {
        throw new DeployerError("Peregrine is serving a model this benchmark cannot read (it is not a .gguf under its models folder).", 422);
      }
      localFile = modelPath.slice(prefix.length);
      fileBytes = await statModelFile(volume, localFile);
      if (fileBytes === null) throw new DeployerError(`The model file ${localFile} is not on the Peregrine volume.`, 404);
      label = current.alias ?? localFile;
    } else if (req.source === "finetune") {
      const tag = req.fineTuneTag as string;
      const found = await probeFineTuneExport(tag, DEFAULT_TL_VOLUME, req.quant as ExportQuant);
      sourceFile = found.file;
      // Not the name the deploy uses (<tag>.gguf): a benchmark must never replace the file Peregrine serves.
      localFile = found.file;
      fileBytes = found.sizeBytes;
      fetchFirst = true;
      label = tag;
    } else {
      localFile = req.hfFile.split("/").pop() as string;
      const cached = await statModelFile(volume, localFile);
      fetchFirst = cached === null;
      fileBytes = cached ?? (await resolveHfFileSize({ fileSizeBytes: req.fileSizeBytes, hfRepo: req.hfRepo, hfFile: req.hfFile, hfToken: req.hfToken }));
      label = req.hfRepo;
    }

    const capacity = await getHostCapacity();
    const threads = Math.min(req.threads ?? current.threads ?? 6, capacity.guardrails.maxPeregrineCpus);
    const { estimatedRamBytes, violations } = evaluatePeregrineBenchGuardrails(
      capacity,
      { threads: req.threads ?? threads, promptTokens: req.promptTokens, tokens: req.tokens },
      fileBytes,
      req.source === "hf" && fetchFirst
    );
    if (violations.length > 0) throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);

    const plan: Plan = {
      req,
      threads,
      image,
      volume,
      localFile,
      sourceFile,
      fetchFirst,
      fileBytes,
      quant: quantOfFile(localFile),
      estimatedRamBytes,
      label,
    };
    state = {
      phase: req.source === "hf" ? (fetchFirst ? "downloading" : "running") : req.source === "finetune" ? "copying" : "running",
      message: `Preparing ${localFile}…`,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      result: null,
      target: {
        source: req.source,
        label,
        hfRepo: req.source === "hf" ? req.hfRepo : null,
        fineTuneTag: req.fineTuneTag,
        file: localFile,
        quant: plan.quant,
        fileBytes,
        threads,
        promptTokens: req.promptTokens,
        tokens: req.tokens,
        estimatedRamBytes,
      },
    };
    void runBenchBackground(plan);
    return state;
  } catch (err) {
    releaseEngineOp();
    throw err;
  }
}

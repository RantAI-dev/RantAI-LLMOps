/**
 * Client-safe types and formatting helpers for the unified engine deployer
 * (`rantai-deployer`) capacity & start/stop controls.
 *
 * Kept free of Node-only imports (`node:fs`, `node:os`, `docker-client`) so
 * React components can import directly without pulling server code into the
 * browser bundle.
 */
import type { EngineId } from "@/lib/engine-catalog";

export const GIB = 1024 ** 3;

export type GuardrailConfig = {
  /** Minimum host memory kept free at all times (GiB). Hard-blocked if violated. */
  minFreeMemoryGiB: number;
  /** Maximum CPU cores allowed for Peregrine (CPU engine). */
  maxPeregrineCpus: number;
  /** Minimum host disk space kept free (GiB). Hard-blocked if violated. */
  minFreeDiskGiB: number;
};

export type GuardrailViolation = {
  code: "memory_low" | "disk_low" | "cpu_cap_exceeded";
  message: string;
};

export type ManagedEngineStatus = {
  id: EngineId;
  containerName: string;
  exists: boolean;
  running: boolean;
  /** Docker container state ("running", "exited", "created", "restarting", "missing"). */
  state: string;
  image: string | null;
  /** Live memory usage in bytes (when running), else 0. */
  memoryBytes: number;
  /** Container HostConfig.Memory limit in bytes, or null if unlimited. */
  memoryLimitBytes: number | null;
  /** Container HostConfig.NanoCpus in cores, or null if unlimited. */
  cpuLimitCores: number | null;
  /** Conservative RAM estimate needed when starting this container from stopped. */
  estimatedStartBytes: number;
  /** Preflight violations if `start` were attempted right now (empty when running or allowed). */
  startViolations: GuardrailViolation[];
};

/**
 * A speech service: speech recognition (`rantai-asr`) or text to speech (`rantai-tts`). Neither is one of the four
 * managed inference engines (the Playground, metrics and LoRA tools read that list), so they are reported next to
 * them, never inside `engines`.
 */
export type SpeechServiceStatus = {
  id: "asr" | "tts";
  label: "Speech recognition" | "Text to speech";
  containerName: string;
  exists: boolean;
  running: boolean;
  state: string;
  image: string | null;
  /** Live memory of the container (cgroup working set), 0 when not running. */
  memoryBytes: number;
  /** What the container reserves on the unified memory: for ASR its GPU share of total plus about 1 GiB; for TTS its memory limit (0 when unknown). */
  reservedBytes: number;
  gpuUtil: number | null;
  model: string | null;
  servedName: string | null;
};

export type HostCapacity = {
  ts: string;
  memory: {
    totalBytes: number;
    availableBytes: number;
    usedBytes: number;
    reservedBufferBytes: number;
    /** Safe memory available above the mandatory buffer (`max(0, available - buffer)`). */
    allocatableBytes: number;
    /** Sum of live memory used by the 4 managed inference engines, plus `speechMemoryBytes`. */
    enginesMemoryBytes: number;
    /** Memory counted for the speech services (recognition and text to speech): for each, the larger of its cgroup memory and its reservation, 0 when it is not running. */
    speechMemoryBytes?: number;
    /** Host memory used outside the 4 managed engines (OS, Socratic, RantAI Agents, etc.). */
    otherHostMemoryBytes: number;
  };
  cpu: {
    totalCores: number;
    load1m: number;
    load5m: number;
    load15m: number;
    /** Sum of CPU caps on currently running managed engines with explicit NanoCpus. */
    allocatedEngineCores: number;
    peregrineMaxCores: number;
  };
  disk: {
    totalBytes: number;
    freeBytes: number;
    minFreeBytes: number;
    ok: boolean;
  };
  guardrails: GuardrailConfig;
  engines: ManagedEngineStatus[];
  /** Speech services outside `engines`. Absent when the deployer is older than the frontend. */
  speech?: SpeechServiceStatus[];
};

export type EngineControlAction = "start" | "stop";

export type EngineControlResult = {
  ok: true;
  engine: EngineId;
  action: EngineControlAction;
  containerName: string;
  alreadyInState: boolean;
  capacity: HostCapacity;
};

export type CapacityApiResponse = {
  configured: boolean;
  reachable: boolean;
  error?: string;
  capacity: HostCapacity | null;
};

export function formatGiB(bytes: number, decimals = 1): string {
  const gib = bytes / GIB;
  if (!Number.isFinite(gib) || gib <= 0) return "0 GiB";
  return `${gib.toFixed(decimals)} GiB`;
}

// ── Peregrine model switch / deploy types & shared pure estimators ──────────

/** The released image (multi-arch). An explicit PEREGRINE_IMAGE pins it and moves a running Peregrine onto it at the next deploy. */
export const DEFAULT_PEREGRINE_IMAGE = "ghcr.io/rantai-dev/peregrine:0.4.2";

/** The image a deploy runs: the PEREGRINE_IMAGE pin, else the current container's image, else the release. */
export function pickPeregrineImage(pinned: string | undefined, current: string | undefined): string {
  return pinned?.trim() || current || DEFAULT_PEREGRINE_IMAGE;
}

/**
 * The released Peregrine version (e.g. "0.4.2") to name in a command for another machine: the tag of the image
 * this box runs when that is a released version, else the version of DEFAULT_PEREGRINE_IMAGE. A local build tag
 * (e.g. "rantai-peregrine:fix1") is not something another machine can install.
 */
export function peregrineVersionFromImage(image: string | null | undefined): string {
  const tag = (image ?? "").split("/").pop()?.split("@")[0]?.split(":")[1] ?? "";
  const m = /^v?(\d+\.\d+\.\d+)$/.exec(tag);
  return m ? m[1] : (DEFAULT_PEREGRINE_IMAGE.split(":").pop() as string);
}

export type PeregrineRuntimeConfig = {
  file: string | null;
  alias: string | null;
  threads: number | null;
  ctx: number | null;
  slots: number | null;
  image: string | null;
};

export type PeregrineDeployInput = {
  hfRepo: string;
  hfFile: string;
  alias: string;
  threads: number;
  ctx: number;
  slots: number;
  fileSizeBytes?: number | null;
};

export type PeregrineDeployPhase = "idle" | "fetching" | "recreating" | "ready" | "error";

export type PeregrineDeployStatus = {
  phase: PeregrineDeployPhase;
  message: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  target: {
    /** `hf`: a GGUF from Hugging Face. `finetune`: the GGUF a fine-tune was exported to. */
    source?: "hf" | "finetune";
    /** For `finetune`: the export tag (rantai-<name>-<job>), whose GGUF lives in rantai_merged/<tag>/. */
    fineTuneTag?: string | null;
    hfRepo: string;
    /** For `finetune`: the exported file that was picked, e.g. rantai-ask-ab12cd34.q4_k_m.gguf. */
    hfFile: string;
    alias: string;
    threads: number;
    ctx: number;
    slots: number;
    estimatedRamBytes: number;
  } | null;
  current: PeregrineRuntimeConfig;
};

/**
 * Shared conservative RAM estimate for loading a GGUF file in Peregrine:
 * file weights (~1.25x for mmap/dequant buffers) + KV cache proportional to
 * ctx * slots + 300 MiB runtime baseline.
 */
export function estimatePeregrineMemoryBytes(fileSizeBytes: number, ctx: number, slots: number): number {
  const weights = Math.max(0, fileSizeBytes) * 1.25;
  const kvCache = (Math.max(512, ctx) / 8192) * Math.max(1, slots) * (128 * 1024 * 1024);
  const runtime = 300 * 1024 * 1024;
  return Math.ceil(weights + kvCache + runtime);
}

/** Derive a clean short served alias from a GGUF filename, e.g. "Qwen3-1.7B-Q4_K_M.gguf" -> "qwen3-1.7b". */
export function defaultPeregrineAlias(hfFile: string): string {
  const base = hfFile.split("/").pop() ?? hfFile;
  const noExt = base.replace(/\.gguf$/i, "");
  const noQuant = noExt.replace(/[._-](?:(?:IQ|Q)\d[A-Za-z0-9_]*|F16|F32|BF16)$/i, "");
  const clean = (noQuant || noExt)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "peregrine";
}

// ── Ollama live RAM control types ───────────────────────────────────────────

export type OllamaInstalledItem = {
  id: string;
  name: string;
  sizeMb: number | null;
  capabilities: string[];
};

export type OllamaLoadedItem = {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt: string | null;
};

export type OllamaManageResponse = {
  available: boolean;
  installed: OllamaInstalledItem[];
  loaded: OllamaLoadedItem[];
};

// ── GPU engines (vLLM / SGLang) deploy & switch types ───────────────────────

export type GpuEngineId = "vllm" | "sglang";

export function isGpuEngineId(v: string): v is GpuEngineId {
  return v === "vllm" || v === "sglang";
}

export type GpuEngineRuntimeConfig = {
  baseModel: string | null;
  servedName: string | null;
  gpuUtil: number | null;
  maxModelLen: number | null;
  quant: string | null;
  image: string | null;
};

export type GpuEngineDeployPhase = "idle" | "pulling" | "recreating" | "ready" | "error";

export type GpuEngineDeployStatus = {
  engine: GpuEngineId;
  phase: GpuEngineDeployPhase;
  message: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  target: {
    baseModel: string;
    servedName: string;
    gpuUtil: number;
    maxModelLen: number;
    quant: string;
    estimatedRamBytes: number;
  } | null;
  current: GpuEngineRuntimeConfig;
};

/**
 * Conservative unified-memory estimate for launching vLLM or SGLang:
 * - vLLM's `--gpu-memory-utilization` reserves a fraction of TOTAL GPU/unified memory.
 * - SGLang's `--mem-fraction-static` reserves a fraction of CURRENTLY FREE memory (+ runtime overhead).
 * When parameter count is known, also enforces a lower bound based on weight precision.
 */
export function estimateGpuEngineMemoryBytes(opts: {
  engine: GpuEngineId;
  gpuUtil: number;
  totalHostBytes: number;
  effectiveAvailableBytes: number;
  quant?: string;
  estimatedParamsBillions?: number | null;
}): number {
  const frac = Math.min(0.95, Math.max(0.05, opts.gpuUtil));
  const poolBytes =
    opts.engine === "vllm"
      ? Math.ceil(opts.totalHostBytes * frac)
      : Math.ceil(opts.effectiveAvailableBytes * frac + 2 * GIB);

  let weightFloor = 0;
  if (opts.estimatedParamsBillions && opts.estimatedParamsBillions > 0) {
    const q = (opts.quant ?? "").toLowerCase();
    const bytesPerParam =
      q === "awq" || q === "gptq" || q === "bitsandbytes"
        ? 0.7
        : q === "fp8"
          ? 1.15
          : 2.15;
    weightFloor = Math.ceil(opts.estimatedParamsBillions * bytesPerParam * GIB + 1.5 * GIB);
  }

  return Math.max(poolBytes, weightFloor, Math.round(3 * GIB));
}

// ── Speech recognition (ASR) engine: a separate, small vLLM container serving Whisper ──────────────────────────

export type AsrDeployPhase = "idle" | "pulling" | "starting" | "ready" | "failed" | "stopped";

/** What the frontend sees of the ASR engine. Never carries a token. */
export type AsrDeployStatus = {
  phase: AsrDeployPhase;
  message: string | null;
  error: string | null;
  /** The model being served (or being started): a Hugging Face id or a Transformer Lab model path. */
  model: string | null;
  servedName: string | null;
  gpuUtil: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** How long the warm-up transcription took (the engine's first request is slow); set once the deploy is ready. */
  warmupMs?: number;
  container: { exists: boolean; running: boolean };
};

/** GPU share of one ASR container (`--gpu-memory-utilization`): Whisper is small, so this is a low fraction. */
export const ASR_GPU_UTIL_MIN = 0.02;
export const ASR_GPU_UTIL_MAX = 0.12;
export const ASR_GPU_UTIL_DEFAULT = 0.05;

/** Host memory the speech container reserves: its GPU share of total (unified) memory plus about 1 GiB. */
export const ASR_BASE_OVERHEAD_BYTES = 1 * GIB;
export function estimateAsrMemoryBytes(gpuUtil: number, totalBytes: number): number {
  return Math.ceil(gpuUtil * totalBytes + ASR_BASE_OVERHEAD_BYTES);
}

/** Name of the speech recognition container (`rantai-asr`, or `ASR_CONTAINER_NAME`). */
export const asrContainerName = () => process.env.ASR_CONTAINER_NAME?.trim() || "rantai-asr";

// ── Text to speech (TTS) engine: a small Python server (docker/speech/tts_server.py) in the vLLM image, on CPU ──────

export type TtsDeployPhase = "idle" | "pulling" | "starting" | "ready" | "failed" | "stopped";
export type TtsDevice = "cpu" | "cuda";

/** One model the TTS container loads: a Hugging Face repo id or a fine-tuned model under /root/.transformerlab. */
export type TtsModelSpec = { model: string; servedName: string };

/** What the frontend sees of the TTS engine. Never carries a token. */
export type TtsDeployStatus = {
  phase: TtsDeployPhase;
  message: string | null;
  error: string | null;
  models: TtsModelSpec[] | null;
  device: TtsDevice | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** How long the warm-up syntheses took in total, set once the deploy is ready. */
  warmupMs?: number;
  container: { exists: boolean; running: boolean };
};

/** Memory limit (cgroup) of the TTS container: it is counted as reserved, since the model runs on the CPU. */
export const TTS_MEMORY_LIMIT_DEFAULT_BYTES = 4 * GIB;
export const TTS_MAX_MODELS = 3;
export const TTS_THREADS_DEFAULT = 4;
export const TTS_THREADS_MAX = 8;

/** Name of the text-to-speech container (`rantai-tts`, or `TTS_CONTAINER_NAME`). */
export const ttsContainerName = () => process.env.TTS_CONTAINER_NAME?.trim() || "rantai-tts";
export const ttsMemoryLimitBytes = () => {
  const n = Number(process.env.TTS_MEMORY_LIMIT_BYTES);
  return Number.isFinite(n) && n >= 1 * GIB ? Math.floor(n) : TTS_MEMORY_LIMIT_DEFAULT_BYTES;
};

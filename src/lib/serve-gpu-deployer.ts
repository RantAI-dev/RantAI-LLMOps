/**
 * Unified GPU inference engine deployer for vLLM and SGLang (runs inside
 * `rantai-deployer`, the sole internal container with Docker socket access).
 *
 * Flow:
 *   1. Synchronous validation (`parseGpuDeployRequest`) + host capacity & hard
 *      guardrail check (`evaluateGpuDeployGuardrails`: unified RAM >= 8 GiB
 *      buffer accounting for freed RAM if this engine is currently running,
 *      host disk >= 20 GiB).
 *   2. Acquires the shared single-op mutex (`acquireEngineOp`) and returns 202
 *      Accepted so model weight downloads / CUDA startup never time out HTTP.
 *   3. Background workflow:
 *      - Checks `dockerInspectImage(image)` first; pulls only if missing locally.
 *      - Stops & renames existing managed container to `<name>-prev`.
 *      - Recreates `rantai-vllm-managed` (aliases: vllm8b, vllm, vllm-managed) or
 *        `rantai-sglang-managed` (aliases: sglang8b, sglang, sglang-managed) with
 *        NVIDIA GPU access, shared HF cache + TL data volumes, and cgroup Memory
 *        capped within allocatable headroom.
 *      - Polls `/v1/models` while checking container liveness (fails fast if
 *        container exits); rolls back to `<name>-prev` automatically on error.
 */
import {
  dockerAvailable,
  dockerCreate,
  dockerInspect,
  dockerInspectImage,
  dockerLogs,
  dockerPull,
  dockerRemove,
  dockerRename,
  dockerStart,
  dockerStop,
  dockerUpdate,
} from "@/lib/docker-client";
import {
  acquireEngineOp,
  DeployerError,
  getHostCapacity,
  managedContainerName,
  releaseEngineOp,
} from "@/lib/engine-deployer";
import {
  estimateGpuEngineMemoryBytes,
  formatGiB,
  GIB,
  isGpuEngineId,
  type GpuEngineDeployStatus,
  type GpuEngineId,
  type GpuEngineRuntimeConfig,
  type GuardrailViolation,
  type HostCapacity,
} from "@/lib/engine-deployer-types";
import { SGLANG_ENTRYPOINT } from "@/lib/serve-sglang-container";
import { ENTRYPOINT_SCRIPT as VLLM_ENTRYPOINT } from "@/lib/serve-vllm-container";

const HF_MODEL_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SERVED_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ALLOWED_QUANTS = new Set(["", "fp8", "awq", "gptq", "bitsandbytes"]);

const DEFAULT_NETWORK = process.env.VLLM_NETWORK ?? "rantai-llmops_llmops";
const HF_CACHE_VOL = process.env.VLLM_HF_CACHE_VOLUME ?? "rantai-llmops_vllm_hf_cache";
const TL_DATA_VOL = process.env.VLLM_TL_DATA_VOLUME ?? "rantai-llmops_tl_data";
const GPU_HEALTH_TIMEOUT_MS = Number(process.env.DEPLOYER_GPU_HEALTH_TIMEOUT_MS) || 480_000;

const ENGINE_SPEC: Record<
  GpuEngineId,
  {
    defaultImage: () => string;
    port: number;
    aliases: string[];
    healthUrl: () => string;
    defaultGpuUtil: number;
    shell: string;
    entrypoint: string;
  }
> = {
  vllm: {
    defaultImage: () => process.env.VLLM_IMAGE ?? "vllm/vllm-openai:cu130-nightly",
    port: 8000,
    aliases: ["vllm8b", "vllm", "vllm-managed"],
    healthUrl: () => process.env.VLLM_HEALTH_URL ?? "http://vllm8b:8000/v1/models",
    defaultGpuUtil: 0.14,
    shell: "/bin/sh",
    entrypoint: VLLM_ENTRYPOINT,
  },
  sglang: {
    defaultImage: () => process.env.SGLANG_IMAGE ?? "lmsysorg/sglang:v0.5.23-cu130",
    port: 30000,
    aliases: ["sglang8b", "sglang", "sglang-managed"],
    healthUrl: () => process.env.SGLANG_HEALTH_URL ?? "http://sglang8b:30000/v1/models",
    defaultGpuUtil: 0.45,
    shell: "/bin/bash",
    entrypoint: SGLANG_ENTRYPOINT,
  },
};

export type ParsedGpuDeployRequest = {
  engine: GpuEngineId;
  baseModel: string;
  servedName: string;
  gpuUtil: number;
  maxModelLen: number;
  quant: string;
  estimatedParamsBillions: number | null;
  hfToken: string | null;
};

/** Parse current vLLM or SGLang runtime env vars from an inspected container. */
export function parseGpuContainerEnv(
  engine: GpuEngineId,
  env: string[] | null | undefined,
  image: string | null = null
): GpuEngineRuntimeConfig {
  const map = new Map<string, string>();
  for (const entry of env ?? []) {
    const idx = entry.indexOf("=");
    if (idx > 0) map.set(entry.slice(0, idx), entry.slice(idx + 1));
  }
  const num = (v: string | undefined) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  if (engine === "vllm") {
    return {
      baseModel: map.get("VLLM_MODEL") || null,
      servedName: map.get("VLLM_SERVED_NAME") || null,
      gpuUtil: num(map.get("VLLM_GPU_UTIL")),
      maxModelLen: num(map.get("VLLM_MAX_MODEL_LEN")),
      quant: map.get("VLLM_QUANT") || null,
      image,
    };
  }
  return {
    baseModel: map.get("SGLANG_MODEL") || null,
    servedName: map.get("SGLANG_SERVED_NAME") || null,
    gpuUtil: num(map.get("SGLANG_MEM_FRACTION")),
    maxModelLen: num(map.get("SGLANG_CONTEXT_LENGTH")),
    quant: map.get("SGLANG_QUANT") || null,
    image,
  };
}

/** Validate and normalize a vLLM or SGLang deploy request body. */
export function parseGpuDeployRequest(engine: GpuEngineId, raw: unknown): ParsedGpuDeployRequest {
  if (!isGpuEngineId(engine)) {
    throw new DeployerError(`Unsupported GPU engine: ${String(engine)}`, 400);
  }
  if (!raw || typeof raw !== "object") {
    throw new DeployerError("Request body must be a JSON object", 400);
  }
  const b = raw as Record<string, unknown>;
  const baseModel = typeof b.baseModel === "string" ? b.baseModel.trim() : "";
  if (!HF_MODEL_RE.test(baseModel) || baseModel.includes("..")) {
    throw new DeployerError("baseModel must be a valid Hugging Face repo id (owner/name)", 400);
  }

  const servedName = typeof b.servedName === "string" && b.servedName.trim() ? b.servedName.trim() : "base";
  if (!SERVED_NAME_RE.test(servedName)) {
    throw new DeployerError("servedName must be 1–64 chars (letters, digits, '.', '_', '-')", 400);
  }

  const spec = ENGINE_SPEC[engine];
  const gpuUtil = b.gpuUtil === undefined ? spec.defaultGpuUtil : Number(b.gpuUtil);
  if (!Number.isFinite(gpuUtil) || gpuUtil < 0.05 || gpuUtil > 0.85) {
    throw new DeployerError("gpuUtil must be a number between 0.05 and 0.85", 400);
  }

  const maxModelLen = b.maxModelLen === undefined ? 4096 : Number(b.maxModelLen);
  if (!Number.isInteger(maxModelLen) || maxModelLen < 512 || maxModelLen > 65536) {
    throw new DeployerError("maxModelLen must be an integer between 512 and 65536", 400);
  }

  const quant = typeof b.quant === "string" ? b.quant.trim().toLowerCase() : "";
  if (!ALLOWED_QUANTS.has(quant)) {
    throw new DeployerError("quant must be empty or one of: fp8, awq, gptq, bitsandbytes", 400);
  }

  const rawParams =
    b.estimatedParamsBillions === undefined || b.estimatedParamsBillions === null
      ? null
      : Number(b.estimatedParamsBillions);
  if (rawParams !== null && (!Number.isFinite(rawParams) || rawParams <= 0 || rawParams > 1000)) {
    throw new DeployerError("estimatedParamsBillions must be a positive number", 400);
  }

  const hfToken = typeof b.hfToken === "string" && b.hfToken.trim() ? b.hfToken.trim() : null;

  return {
    engine,
    baseModel,
    servedName,
    gpuUtil: Math.round(gpuUtil * 100) / 100,
    maxModelLen,
    quant,
    estimatedParamsBillions: rawParams,
    hfToken,
  };
}

/** Pure hard guardrail check evaluated before deploying/switching vLLM or SGLang. */
export function evaluateGpuDeployGuardrails(
  capacity: HostCapacity,
  req: Pick<ParsedGpuDeployRequest, "engine" | "gpuUtil" | "quant" | "estimatedParamsBillions">
): { estimatedRamBytes: number; effectiveAllocatableBytes: number; violations: GuardrailViolation[] } {
  const violations: GuardrailViolation[] = [];

  const current = capacity.engines.find((e) => e.id === req.engine);
  const freedBytes = current?.running ? current.memoryBytes : 0;
  const effectiveAvailableBytes = capacity.memory.availableBytes + freedBytes;
  const effectiveAllocatableBytes = Math.max(0, effectiveAvailableBytes - capacity.memory.reservedBufferBytes);

  const estimatedRamBytes = estimateGpuEngineMemoryBytes({
    engine: req.engine,
    gpuUtil: req.gpuUtil,
    totalHostBytes: capacity.memory.totalBytes,
    effectiveAvailableBytes,
    quant: req.quant,
    estimatedParamsBillions: req.estimatedParamsBillions,
  });

  if (effectiveAvailableBytes - estimatedRamBytes < capacity.memory.reservedBufferBytes) {
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: launching ${req.engine} needs ~${formatGiB(estimatedRamBytes)}, but only ${formatGiB(effectiveAllocatableBytes)} is allocatable above the mandatory ${capacity.guardrails.minFreeMemoryGiB} GiB buffer. Lower GPU utilization, pick a smaller model, or stop another engine first.`,
    });
  }

  if (capacity.disk.freeBytes > 0 && capacity.disk.freeBytes < capacity.disk.minFreeBytes) {
    violations.push({
      code: "disk_low",
      message: `Insufficient host disk space: ${formatGiB(capacity.disk.freeBytes)} free, below the ${capacity.guardrails.minFreeDiskGiB} GiB minimum guardrail.`,
    });
  }

  return { estimatedRamBytes, effectiveAllocatableBytes, violations };
}

type InternalGpuState = Omit<GpuEngineDeployStatus, "current">;

const defaultState = (engine: GpuEngineId): InternalGpuState => ({
  engine,
  phase: "idle",
  message: null,
  error: null,
  startedAt: null,
  finishedAt: null,
  target: null,
});

const states: Record<GpuEngineId, InternalGpuState> = {
  vllm: defaultState("vllm"),
  sglang: defaultState("sglang"),
};

export function _resetGpuDeployForTest() {
  states.vllm = defaultState("vllm");
  states.sglang = defaultState("sglang");
}

/** Read current live container env + latest deploy status for vLLM or SGLang. */
export async function getGpuDeployStatus(engine: GpuEngineId): Promise<GpuEngineDeployStatus> {
  let current: GpuEngineRuntimeConfig = {
    baseModel: null,
    servedName: null,
    gpuUtil: null,
    maxModelLen: null,
    quant: null,
    image: null,
  };
  if (dockerAvailable()) {
    try {
      const res = await dockerInspect(managedContainerName(engine));
      if (res.status >= 200 && res.status < 300 && res.json && typeof res.json === "object") {
        const cfg = (res.json as { Config?: { Env?: string[]; Image?: string } }).Config;
        current = parseGpuContainerEnv(engine, cfg?.Env, cfg?.Image ?? null);
      }
    } catch {
      /* best effort */
    }
  }
  return { ...states[engine], current };
}

function buildGpuEnv(req: ParsedGpuDeployRequest): string[] {
  const tokenEnv = req.hfToken ? [`HF_TOKEN=${req.hfToken}`] : [];
  if (req.engine === "vllm") {
    return [
      `VLLM_MODEL=${req.baseModel}`,
      `VLLM_SERVED_NAME=${req.servedName}`,
      `VLLM_GPU_UTIL=${req.gpuUtil}`,
      `VLLM_MAX_MODEL_LEN=${req.maxModelLen}`,
      `VLLM_QUANT=${req.quant}`,
      "VLLM_LORA_MODULES=",
      "VLLM_MAX_LORAS=4",
      "VLLM_MAX_LORA_RANK=16",
      "VLLM_ALLOW_RUNTIME_LORA_UPDATING=True",
      // Required on GB10 Blackwell (CUDA 13 driver + cu130-nightly): avoids CUDA compat lib conflict during EngineCore init.
      "VLLM_ENABLE_CUDA_COMPATIBILITY=0",
      ...tokenEnv,
    ];
  }
  return [
    `SGLANG_MODEL=${req.baseModel}`,
    `SGLANG_SERVED_NAME=${req.servedName}`,
    `SGLANG_MEM_FRACTION=${req.gpuUtil}`,
    `SGLANG_CONTEXT_LENGTH=${req.maxModelLen}`,
    `SGLANG_QUANT=${req.quant}`,
    "SGLANG_LORA_MODULES=",
    ...tokenEnv,
  ];
}

async function waitForGpuEngineHealth(
  containerName: string,
  healthUrl: string,
  timeoutMs = 240_000
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Fail fast if container crashed instead of waiting for the full timeout
    const insp = await dockerInspect(containerName).catch(() => null);
    if (insp && insp.status === 200 && insp.json && typeof insp.json === "object") {
      const data = insp.json as { State?: { Status?: string; ExitCode?: number }; RestartCount?: number };
      const st = data.State;
      if (st?.Status === "exited" || st?.Status === "dead" || st?.Status === "restarting" || (data.RestartCount ?? 0) > 0) {
        return { ok: false, reason: `Container exited early (code ${st?.ExitCode ?? "?"})` };
      }
    }
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(3000), cache: "no-store" });
      if (res.ok) return { ok: true };
    } catch {
      /* still loading weights / compiling CUDA kernels */
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return { ok: false, reason: `Engine did not answer /v1/models within ${Math.round(timeoutMs / 1000)}s` };
}

async function runGpuDeployBackground(req: ParsedGpuDeployRequest): Promise<void> {
  const spec = ENGINE_SPEC[req.engine];
  const containerName = managedContainerName(req.engine);
  const prevName = `${containerName}-prev`;

  try {
    const existing = await dockerInspect(containerName);
    const hasExisting =
      existing.status >= 200 && existing.status < 300 && existing.json && typeof existing.json === "object";
    const existingJson = hasExisting
      ? (existing.json as {
          Config?: { Image?: string };
          NetworkSettings?: { Networks?: Record<string, { Aliases?: string[] }> };
        })
      : null;

    const image = existingJson?.Config?.Image || spec.defaultImage();
    const networkName = Object.keys(existingJson?.NetworkSettings?.Networks ?? {})[0] || DEFAULT_NETWORK;

    // 1. Check whether the image is already cached locally before pulling
    const imgCheck = await dockerInspectImage(image);
    if (imgCheck.status !== 200) {
      states[req.engine] = {
        ...states[req.engine],
        phase: "pulling",
        message: `Pulling image ${image} (first time only)…`,
      };
      const pulled = await dockerPull(image);
      if (pulled.status >= 400) {
        throw new Error(`Could not pull image ${image} (Docker ${pulled.status})`);
      }
    }

    // 2. Recreate container with automatic rollback safety
    states[req.engine] = {
      ...states[req.engine],
      phase: "recreating",
      message: `Starting ${req.engine} with ${req.baseModel} (downloading/loading weights)…`,
    };
    await dockerRemove(prevName).catch(() => {});

    let hadPrev = false;
    if (hasExisting) {
      await dockerStop(containerName, 20).catch(() => {});
      const ren = await dockerRename(containerName, prevName);
      if (ren.status >= 400) {
        throw new Error(`Could not rename existing ${containerName} for rollback (Docker ${ren.status})`);
      }
      hadPrev = true;
    }

    // Start with RestartPolicy=no so any startup crash exits cleanly and triggers fail-fast rollback;
    // promote to unless-stopped via dockerUpdate once /v1/models passes. Leave HostConfig.Memory unset (0)
    // on CUDA unified-memory containers (matches socratic-v5/aql-* on GB10); memory headroom is governed
    // by our preflight guardrail + --gpu-memory-utilization / --mem-fraction-static.
    const newCfg = {
      Image: image,
      Entrypoint: [spec.shell, "-c", spec.entrypoint],
      Cmd: [] as string[],
      Env: buildGpuEnv(req),
      ExposedPorts: { [`${spec.port}/tcp`]: {} },
      HostConfig: {
        Binds: [`${HF_CACHE_VOL}:/root/.cache/huggingface`, `${TL_DATA_VOL}:/root/.transformerlab:ro`],
        IpcMode: "host",
        RestartPolicy: { Name: "no" },
        DeviceRequests: [{ Driver: "nvidia", Count: -1, Capabilities: [["gpu"]] }],
      },
      NetworkingConfig: {
        EndpointsConfig: {
          [networkName]: { Aliases: spec.aliases },
        },
      },
    };

    try {
      const created = await dockerCreate(containerName, newCfg);
      if (created.status >= 400) {
        const detail = (created.json as { message?: string } | null)?.message || created.text.slice(0, 200);
        throw new Error(`Failed to create ${containerName} (Docker ${created.status}): ${detail}`);
      }
      const started = await dockerStart(containerName);
      if (started.status >= 400) {
        throw new Error(`Failed to start ${containerName} (Docker ${started.status})`);
      }
      const health = await waitForGpuEngineHealth(containerName, spec.healthUrl(), GPU_HEALTH_TIMEOUT_MS);
      if (!health.ok) {
        const logs = await dockerLogs(containerName, 80).catch(() => null);
        const lines = (logs?.text ?? "")
          .replace(/[\x00-\x08\x0b-\x1f]+/g, " ")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const errLine = lines.find((l) => /(?:ValueError|RuntimeError|OutOfMemory|CUDA error|No available memory)/i.test(l));
        const tail = errLine || lines.slice(-6).join(" | ");
        throw new Error(`${health.reason}${tail ? `: ${tail.slice(0, 320)}` : ""}`);
      }
      await dockerUpdate(containerName, { RestartPolicy: { Name: "unless-stopped" } }).catch(() => {});
    } catch (swapErr) {
      await dockerStop(containerName, 10).catch(() => {});
      await dockerRemove(containerName).catch(() => {});
      if (hadPrev) {
        await dockerRename(prevName, containerName).catch(() => {});
        await dockerStart(containerName).catch(() => {});
      }
      throw swapErr;
    }

    if (hadPrev) {
      await dockerRemove(prevName).catch(() => {});
    }

    states[req.engine] = {
      ...states[req.engine],
      phase: "ready",
      message: `${req.engine} is serving ${req.baseModel} as "${req.servedName}"`,
      error: null,
      finishedAt: new Date().toISOString(),
    };
  } catch (err) {
    states[req.engine] = {
      ...states[req.engine],
      phase: "error",
      message: null,
      error: err instanceof Error ? err.message : `${req.engine} deploy failed`,
      finishedAt: new Date().toISOString(),
    };
  } finally {
    releaseEngineOp();
  }
}

/**
 * Validate + enforce guardrails synchronously, then launch vLLM or SGLang deploy
 * asynchronously (returns 202 payload).
 */
export async function startGpuEngineDeploy(engine: GpuEngineId, raw: unknown): Promise<GpuEngineDeployStatus> {
  if (!dockerAvailable()) {
    throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  }
  const req = parseGpuDeployRequest(engine, raw);
  const capacity = await getHostCapacity();
  const { estimatedRamBytes, violations } = evaluateGpuDeployGuardrails(capacity, req);
  if (violations.length > 0) {
    throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);
  }

  acquireEngineOp(`deploy:${engine}:${req.servedName}`);
  states[engine] = {
    engine,
    phase: "recreating",
    message: `Preparing ${engine} for ${req.baseModel}…`,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    target: {
      baseModel: req.baseModel,
      servedName: req.servedName,
      gpuUtil: req.gpuUtil,
      maxModelLen: req.maxModelLen,
      quant: req.quant,
      estimatedRamBytes,
    },
  };

  void runGpuDeployBackground(req);
  return getGpuDeployStatus(engine);
}

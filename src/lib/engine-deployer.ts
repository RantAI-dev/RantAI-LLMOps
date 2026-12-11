/**
 * Unified inference-engine deployer logic (runs inside `rantai-deployer`, the
 * sole internal container with access to the Docker socket).
 *
 * Security & safety guarantees:
 *   1. Strict container allowlist: ONLY the 4 inference engines in ENGINE_IDS
 *      (plus the two speech containers, `rantai-asr` and `rantai-tts`, whose names come from server env) can ever be
 *      inspected or controlled. Non-LLMOps containers on the host
 *      (e.g. Socratic vLLM, RantAI Agents, databases, Portainer) are untouchable.
 *   2. Hard guardrails on `start`:
 *      - Host memory buffer >= DEPLOYER_MIN_FREE_MEM_GIB (default 8 GiB)
 *      - Host disk free     >= DEPLOYER_MIN_FREE_DISK_GIB (default 20 GiB)
 *      - Peregrine CPU cap  <= DEPLOYER_MAX_PEREGRINE_CPUS (default 8 cores)
 *      Violations return HTTP 409 and cannot be bypassed by client requests.
 *   3. Single-operation mutex: concurrent start/stop calls return 409 so two
 *      clicks cannot race against the same memory headroom.
 */
import { readFileSync, statfsSync } from "node:fs";
import os from "node:os";

import { dockerAvailable, dockerInfo, dockerInspect, dockerStart, dockerStats, dockerStop } from "@/lib/docker-client";
import { ENGINE_IDS, isEngineId, type EngineId } from "@/lib/engine-catalog";
import {
  asrContainerName,
  estimateAsrMemoryBytes,
  formatGiB,
  GIB,
  type EngineControlAction,
  type EngineControlResult,
  type GuardrailConfig,
  type GuardrailViolation,
  type HostCapacity,
  type ManagedEngineStatus,
  type SpeechServiceStatus,
  ttsContainerName,
} from "@/lib/engine-deployer-types";

export class DeployerError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly violations?: GuardrailViolation[]
  ) {
    super(message);
  }
}

/** Strict allowlist mapping each EngineId to its managed Docker container name.
 *  Names are fixed by server configuration and never come from client input. */
export function managedContainerName(id: EngineId): string {
  switch (id) {
    case "ollama":
      return process.env.OLLAMA_CONTAINER_NAME || "ollama";
    case "peregrine":
      return process.env.PEREGRINE_CONTAINER_NAME || "rantai-peregrine";
    case "vllm":
      return process.env.VLLM_CONTAINER_NAME || process.env.VLLM_MANAGED_NAME || "rantai-vllm-managed";
    case "sglang":
      return process.env.SGLANG_CONTAINER_NAME || process.env.SGLANG_MANAGED_NAME || "rantai-sglang-managed";
  }
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function readGuardrailConfig(): GuardrailConfig {
  return {
    minFreeMemoryGiB: positiveNumber(process.env.DEPLOYER_MIN_FREE_MEM_GIB, 8),
    maxPeregrineCpus: positiveNumber(process.env.DEPLOYER_MAX_PEREGRINE_CPUS, 8),
    minFreeDiskGiB: positiveNumber(process.env.DEPLOYER_MIN_FREE_DISK_GIB, 20),
  };
}

/** Parse Linux `/proc/meminfo` (values are in KiB). Exported for unit tests. */
export function parseProcMeminfo(text: string): { totalBytes: number; availableBytes: number } | null {
  const totalMatch = text.match(/^MemTotal:\s+(\d+)\s+kB/m);
  const availMatch = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  if (!totalMatch) return null;
  const totalBytes = Number(totalMatch[1]) * 1024;
  if (!availMatch) {
    const freeMatch = text.match(/^MemFree:\s+(\d+)\s+kB/m);
    const buffersMatch = text.match(/^Buffers:\s+(\d+)\s+kB/m);
    const cachedMatch = text.match(/^Cached:\s+(\d+)\s+kB/m);
    const availableBytes =
      (Number(freeMatch?.[1] ?? 0) + Number(buffersMatch?.[1] ?? 0) + Number(cachedMatch?.[1] ?? 0)) * 1024;
    return { totalBytes, availableBytes };
  }
  return { totalBytes, availableBytes: Number(availMatch[1]) * 1024 };
}

export function readHostMemory(dockerMemTotal?: number): { totalBytes: number; availableBytes: number } {
  try {
    const parsed = parseProcMeminfo(readFileSync("/proc/meminfo", "utf8"));
    if (parsed && parsed.totalBytes > 0) return parsed;
  } catch {
    /* non-Linux or restricted procfs — fall back to os */
  }
  const totalBytes = dockerMemTotal && dockerMemTotal > 0 ? dockerMemTotal : os.totalmem();
  return { totalBytes, availableBytes: os.freemem() };
}

export function readHostDisk(): { totalBytes: number; freeBytes: number } {
  const target = process.env.DEPLOYER_DISK_PATH || "/";
  try {
    const st = statfsSync(/*turbopackIgnore: true*/ target);
    return {
      totalBytes: Number(st.bsize) * Number(st.blocks),
      freeBytes: Number(st.bsize) * Number(st.bavail),
    };
  } catch {
    return { totalBytes: 0, freeBytes: 0 };
  }
}

type InspectShape = {
  State?: { Running?: boolean; Status?: string };
  Config?: { Image?: string; Env?: string[]; Cmd?: string[] };
  HostConfig?: { Memory?: number; NanoCpus?: number };
};

type StatsShape = {
  memory_stats?: {
    usage?: number;
    stats?: { inactive_file?: number; cache?: number };
  };
};

/** Extract working-set memory from Docker stats (usage minus reclaimable file cache, matching `docker stats`). */
export function extractContainerMemoryBytes(stats: StatsShape | null): number {
  const ms = stats?.memory_stats;
  if (!ms || typeof ms.usage !== "number" || ms.usage <= 0) return 0;
  const cache = ms.stats?.inactive_file ?? ms.stats?.cache ?? 0;
  return Math.max(0, ms.usage - cache);
}

/** Parse a GPU memory utilization fraction (0.05..0.95) from env or command args if present. */
function findGpuFraction(cfg?: { Env?: string[]; Cmd?: string[] }): number | null {
  for (const e of cfg?.Env ?? []) {
    const m = e.match(/^(?:VLLM_GPU_UTIL|SGLANG_MEM_FRACTION)=([0-9.]+)$/);
    if (m) {
      const f = Number(m[1]);
      if (Number.isFinite(f) && f >= 0.05 && f <= 0.95) return f;
    }
  }
  const cmd = (cfg?.Cmd ?? []).join(" ");
  const flagMatch = cmd.match(/(?:--gpu-memory-utilization|--mem-fraction-static)[=\s]+([0-9.]+)/);
  if (flagMatch) {
    const f = Number(flagMatch[1]);
    if (Number.isFinite(f) && f >= 0.05 && f <= 0.95) return f;
  }
  return null;
}

/**
 * Conservative estimate of host RAM needed to start an existing engine container.
 * Used as a preflight guardrail against the mandatory host free-memory buffer.
 */
export function estimateStartBytes(id: EngineId, inspect: InspectShape | null, totalMemBytes: number): number {
  const memLimit = inspect?.HostConfig?.Memory && inspect.HostConfig.Memory > 0 ? inspect.HostConfig.Memory : null;

  if (id === "ollama") {
    // Ollama daemon starts light and loads GGUF weights on demand.
    return Math.round(1 * GIB);
  }
  if (id === "peregrine") {
    // Small CPU GGUFs (e.g. Qwen3-1.7B Q4_K_M ~1.8 GiB); cap by container mem_limit if smaller.
    const baseline = Math.round(2 * GIB);
    return memLimit ? Math.min(baseline, memLimit) : baseline;
  }
  // vLLM & SGLang (GPU engines on unified memory)
  const fraction = findGpuFraction(inspect?.Config);
  if (fraction && totalMemBytes > 0) {
    return Math.round(totalMemBytes * fraction);
  }
  if (memLimit) return memLimit;
  return Math.round(8 * GIB);
}

/** Pure guardrail check evaluated before starting any engine container. */
export function evaluateStartGuardrails(
  memory: { availableBytes: number; reservedBufferBytes: number; allocatableBytes: number },
  disk: { freeBytes: number; minFreeBytes: number },
  guardrails: GuardrailConfig,
  engine: Pick<ManagedEngineStatus, "id" | "estimatedStartBytes" | "cpuLimitCores">
): GuardrailViolation[] {
  const violations: GuardrailViolation[] = [];

  const remainingAfterStart = memory.availableBytes - engine.estimatedStartBytes;
  if (remainingAfterStart < memory.reservedBufferBytes) {
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: starting ${engine.id} needs ~${formatGiB(engine.estimatedStartBytes)}, but only ${formatGiB(memory.allocatableBytes)} is allocatable above the mandatory ${guardrails.minFreeMemoryGiB} GiB safety buffer. Stop another engine first.`,
    });
  }

  if (disk.freeBytes > 0 && disk.freeBytes < disk.minFreeBytes) {
    violations.push({
      code: "disk_low",
      message: `Insufficient host disk space: ${formatGiB(disk.freeBytes)} free, below the ${guardrails.minFreeDiskGiB} GiB minimum guardrail.`,
    });
  }

  if (engine.id === "peregrine" && engine.cpuLimitCores !== null && engine.cpuLimitCores > guardrails.maxPeregrineCpus) {
    violations.push({
      code: "cpu_cap_exceeded",
      message: `Peregrine container CPU limit (${engine.cpuLimitCores} cores) exceeds the ${guardrails.maxPeregrineCpus}-core host guardrail.`,
    });
  }

  return violations;
}

async function inspectManagedEngine(
  id: EngineId,
  totalMemBytes: number
): Promise<Omit<ManagedEngineStatus, "startViolations">> {
  const containerName = managedContainerName(id);
  const res = await dockerInspect(containerName);
  if (res.status === 404 || !res.json || typeof res.json !== "object") {
    return {
      id,
      containerName,
      exists: false,
      running: false,
      state: "missing",
      image: null,
      memoryBytes: 0,
      memoryLimitBytes: null,
      cpuLimitCores: null,
      estimatedStartBytes: estimateStartBytes(id, null, totalMemBytes),
    };
  }
  const data = res.json as InspectShape;
  const running = Boolean(data.State?.Running);
  const state = data.State?.Status ?? (running ? "running" : "exited");
  const memoryLimitBytes = data.HostConfig?.Memory && data.HostConfig.Memory > 0 ? data.HostConfig.Memory : null;
  const cpuLimitCores =
    data.HostConfig?.NanoCpus && data.HostConfig.NanoCpus > 0
      ? Math.round((data.HostConfig.NanoCpus / 1e9) * 100) / 100
      : null;

  let memoryBytes = 0;
  if (running) {
    try {
      const st = await dockerStats(containerName);
      if (st.status >= 200 && st.status < 300) {
        memoryBytes = extractContainerMemoryBytes(st.json as StatsShape | null);
      }
    } catch {
      /* stats best-effort */
    }
  }

  return {
    id,
    containerName,
    exists: true,
    running,
    state,
    image: data.Config?.Image ?? null,
    memoryBytes,
    memoryLimitBytes,
    cpuLimitCores,
    estimatedStartBytes: estimateStartBytes(id, data, totalMemBytes),
  };
}

/** The first model of the TTS container's `TTS_MODELS` env (a JSON list of `{name, path}`), or null when it is unreadable. */
function firstTtsModel(raw: string | undefined, key: "name" | "path"): string | null {
  try {
    const first = (JSON.parse(raw ?? "[]") as { name?: unknown; path?: unknown }[])[0];
    const v = first?.[key];
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  }
}

/**
 * A speech container (`rantai-asr` or `rantai-tts`). It is not a managed engine, so it is read on its own. Its memory is
 * the larger of what its cgroup reports and what it reserves (GPU share of the unified memory plus ~1 GiB): CUDA
 * allocations on a unified-memory host do not always show up in the cgroup.
 */
async function inspectSpeechService(id: "asr" | "tts", totalMemBytes: number): Promise<SpeechServiceStatus> {
  const containerName = id === "asr" ? asrContainerName() : ttsContainerName();
  const base: SpeechServiceStatus = {
    id,
    label: id === "asr" ? "Speech recognition" : "Text to speech",
    containerName,
    exists: false,
    running: false,
    state: "missing",
    image: null,
    memoryBytes: 0,
    reservedBytes: 0,
    gpuUtil: null,
    model: null,
    servedName: null,
  };
  const res = await dockerInspect(containerName).catch(() => null);
  if (!res || res.status === 404 || !res.json || typeof res.json !== "object") return base;
  const data = res.json as InspectShape;
  const running = Boolean(data.State?.Running);
  const env = new Map<string, string>();
  for (const e of data.Config?.Env ?? []) {
    const i = e.indexOf("=");
    if (i > 0) env.set(e.slice(0, i), e.slice(i + 1));
  }
  const util = Number(env.get("ASR_GPU_UTIL"));
  const gpuUtil = id === "asr" && Number.isFinite(util) && util > 0 ? util : null;
  // The TTS model runs on the CPU, so what it reserves is its cgroup memory limit, not a GPU share.
  const limit = typeof data.HostConfig?.Memory === "number" && data.HostConfig.Memory > 0 ? data.HostConfig.Memory : 0;
  const reservedBytes = id === "asr" ? (gpuUtil && totalMemBytes > 0 ? estimateAsrMemoryBytes(gpuUtil, totalMemBytes) : 0) : limit;
  let memoryBytes = 0;
  if (running) {
    try {
      const st = await dockerStats(containerName);
      if (st.status >= 200 && st.status < 300) memoryBytes = extractContainerMemoryBytes(st.json as StatsShape | null);
    } catch {
      /* stats best-effort */
    }
  }
  return {
    ...base,
    exists: true,
    running,
    state: data.State?.Status ?? (running ? "running" : "exited"),
    image: data.Config?.Image ?? null,
    memoryBytes,
    reservedBytes,
    gpuUtil,
    model: id === "asr" ? env.get("ASR_MODEL") || null : firstTtsModel(env.get("TTS_MODELS"), "path"),
    servedName: id === "asr" ? env.get("ASR_SERVED_NAME") || null : firstTtsModel(env.get("TTS_MODELS"), "name"),
  };
}

/** Collect real-time host memory, CPU, disk, guardrails, the 4 managed engines' state and the speech service. */
export async function getHostCapacity(): Promise<HostCapacity> {
  if (!dockerAvailable()) {
    throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  }
  const guardrails = readGuardrailConfig();
  let dockerMemTotal = 0;
  let dockerNcpu = 0;
  try {
    const info = await dockerInfo();
    if (info.status >= 200 && info.status < 300 && info.json && typeof info.json === "object") {
      const j = info.json as { MemTotal?: number; NCPU?: number };
      dockerMemTotal = typeof j.MemTotal === "number" ? j.MemTotal : 0;
      dockerNcpu = typeof j.NCPU === "number" ? j.NCPU : 0;
    }
  } catch {
    /* fall back to proc/os */
  }

  const hostMem = readHostMemory(dockerMemTotal);
  const hostDisk = readHostDisk();
  const [load1m, load5m, load15m] = os.loadavg();
  const totalCores = dockerNcpu || os.cpus().length || 1;

  const [rawEngines, asr, tts] = await Promise.all([
    Promise.all(ENGINE_IDS.map((id) => inspectManagedEngine(id, hostMem.totalBytes))),
    inspectSpeechService("asr", hostMem.totalBytes),
    inspectSpeechService("tts", hostMem.totalBytes),
  ]);

  const usedBytes = Math.max(0, hostMem.totalBytes - hostMem.availableBytes);
  const reservedBufferBytes = Math.round(guardrails.minFreeMemoryGiB * GIB);
  const allocatableBytes = Math.max(0, hostMem.availableBytes - reservedBufferBytes);
  const speechMemoryBytes = [asr, tts].reduce((sum, s) => sum + (s.running ? Math.max(s.memoryBytes, s.reservedBytes) : 0), 0);
  const enginesMemoryBytes = rawEngines.reduce((sum, e) => sum + (e.running ? e.memoryBytes : 0), 0) + speechMemoryBytes;
  const otherHostMemoryBytes = Math.max(0, usedBytes - enginesMemoryBytes);
  const allocatedEngineCores =
    Math.round(rawEngines.reduce((sum, e) => sum + (e.running && e.cpuLimitCores ? e.cpuLimitCores : 0), 0) * 100) /
    100;

  const minFreeBytes = Math.round(guardrails.minFreeDiskGiB * GIB);
  const diskInfo = {
    totalBytes: hostDisk.totalBytes,
    freeBytes: hostDisk.freeBytes,
    minFreeBytes,
    ok: hostDisk.freeBytes === 0 || hostDisk.freeBytes >= minFreeBytes,
  };
  const memSummary = {
    totalBytes: hostMem.totalBytes,
    availableBytes: hostMem.availableBytes,
    usedBytes,
    reservedBufferBytes,
    allocatableBytes,
    enginesMemoryBytes,
    speechMemoryBytes,
    otherHostMemoryBytes,
  };

  const engines: ManagedEngineStatus[] = rawEngines.map((e) => ({
    ...e,
    startViolations:
      e.exists && !e.running ? evaluateStartGuardrails(memSummary, diskInfo, guardrails, e) : [],
  }));

  return {
    ts: new Date().toISOString(),
    memory: memSummary,
    cpu: {
      totalCores,
      load1m: Math.round(load1m * 100) / 100,
      load5m: Math.round(load5m * 100) / 100,
      load15m: Math.round(load15m * 100) / 100,
      allocatedEngineCores,
      peregrineMaxCores: guardrails.maxPeregrineCpus,
    },
    disk: diskInfo,
    guardrails,
    engines,
    speech: [asr, tts],
  };
}

let inFlightOp: string | null = null;

/** Shared single-operation mutex across Start/Stop and model deploys. */
export function acquireEngineOp(label: string): void {
  if (inFlightOp) {
    throw new DeployerError(`Another engine operation (${inFlightOp}) is already in progress. Try again in a moment.`, 409);
  }
  inFlightOp = label;
}

export function releaseEngineOp(): void {
  inFlightOp = null;
}

/** Test helper to inspect or reset mutex state. */
export function _resetInFlightForTest() {
  inFlightOp = null;
}

export function parseEngineControlBody(raw: unknown): { engine: EngineId } {
  if (!raw || typeof raw !== "object") throw new DeployerError("Request body must be a JSON object", 400);
  const engine = (raw as { engine?: unknown }).engine;
  if (typeof engine !== "string" || !isEngineId(engine)) {
    throw new DeployerError(`engine must be one of: ${ENGINE_IDS.join(", ")}`, 400);
  }
  return { engine };
}

/**
 * Start or stop one of the 4 allowlisted inference engine containers.
 * Enforces the single-action mutex and (on start) all hard resource guardrails.
 */
export async function controlEngine(engineId: EngineId, action: EngineControlAction): Promise<EngineControlResult> {
  if (!isEngineId(engineId)) {
    throw new DeployerError(`Unknown engine: ${String(engineId)}`, 400);
  }
  if (!dockerAvailable()) {
    throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  }
  acquireEngineOp(`${action}:${engineId}`);
  try {
    const capacity = await getHostCapacity();
    const target = capacity.engines.find((e) => e.id === engineId);
    if (!target || !target.exists) {
      const name = target?.containerName ?? managedContainerName(engineId);
      throw new DeployerError(
        `Container "${name}" does not exist on this host. Create it via Compose/Portainer first (or deploy a model once model deployment is enabled).`,
        404
      );
    }

    if (action === "stop") {
      if (!target.running) {
        return {
          ok: true,
          engine: engineId,
          action,
          containerName: target.containerName,
          alreadyInState: true,
          capacity,
        };
      }
      const stopRes = await dockerStop(target.containerName, 20);
      if (stopRes.status >= 400 && stopRes.status !== 304) {
        throw new DeployerError(`Failed to stop ${target.containerName} (Docker ${stopRes.status})`, 502);
      }
      const fresh = await getHostCapacity();
      return {
        ok: true,
        engine: engineId,
        action,
        containerName: target.containerName,
        alreadyInState: false,
        capacity: fresh,
      };
    }

    // action === "start"
    if (target.running) {
      return {
        ok: true,
        engine: engineId,
        action,
        containerName: target.containerName,
        alreadyInState: true,
        capacity,
      };
    }

    const violations = evaluateStartGuardrails(capacity.memory, capacity.disk, capacity.guardrails, target);
    if (violations.length > 0) {
      throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);
    }

    const startRes = await dockerStart(target.containerName);
    if (startRes.status >= 400 && startRes.status !== 304) {
      throw new DeployerError(`Failed to start ${target.containerName} (Docker ${startRes.status})`, 502);
    }

    const fresh = await getHostCapacity();
    return {
      ok: true,
      engine: engineId,
      action,
      containerName: target.containerName,
      alreadyInState: false,
      capacity: fresh,
    };
  } finally {
    releaseEngineOp();
  }
}

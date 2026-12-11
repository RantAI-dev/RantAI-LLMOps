/**
 * DEMO answers for the RantAI deployer (`engineDeployerCall`). In DEMO_MODE there is no deployer, so the host
 * capacity panel, the engine cards, the speech engines and the CPU benchmark read these instead. Memory figures
 * are anchored on a real reading of the NVIDIA GB10 box (MemAvailable 21.97 GiB, speech recognition container
 * 3.74 GB live / 7.60 GB reserved, guardrails 8 GiB memory / 8 Peregrine CPUs / 20 GiB disk); the vLLM size, the
 * CPU load and the disk size are ILLUSTRATIVE and only keep the panel consistent with itself.
 */
import type { PeregrineBenchStatus } from "@/lib/cpu-bench";
import {
  GIB,
  type AsrDeployStatus,
  type GpuEngineDeployStatus,
  type HostCapacity,
  type ManagedEngineStatus,
  type PeregrineDeployStatus,
  type SpeechServiceStatus,
  type TtsDeployStatus,
} from "@/lib/engine-deployer-types";
import { DEMO_ASR_MODEL_PATH, DEMO_ASR_SERVED, DEMO_TTS_MODEL_PATH, DEMO_TTS_SERVED, demoTrainedSpeechModels } from "@/lib/demo/speech";

const MB = 1024 * 1024;
const TOTAL_BYTES = 124_518 * MB; // GB10 unified memory, as the GPU panel reports it
const AVAILABLE_BYTES = Math.round(21.97 * GIB);
const BUFFER_BYTES = 8 * GIB;
const VLLM_BYTES = Math.round(85 * GIB); // ILLUSTRATIVE (--gpu-memory-utilization 0.7 of total)
const OLLAMA_BYTES = 395_800_576;
const ASR_LIVE_BYTES = 3_740_553_216;
const ASR_RESERVED_BYTES = 7_603_551_028;
const TTS_LIVE_BYTES = 612 * MB; // ILLUSTRATIVE
const TTS_RESERVED_BYTES = 4 * GIB; // the default memory limit of the TTS container

const START = "2026-12-11T02:00:00.000Z";
const READY = "2026-12-11T02:01:05.000Z";

function engines(): ManagedEngineStatus[] {
  const base = { exists: true, memoryLimitBytes: null, cpuLimitCores: null, startViolations: [] };
  return [
    { ...base, id: "ollama", containerName: "rantai-ollama", running: true, state: "running", image: "ollama/ollama:latest", memoryBytes: OLLAMA_BYTES, estimatedStartBytes: 2 * GIB },
    { ...base, id: "vllm", containerName: "rantai-vllm", running: true, state: "running", image: null, memoryBytes: VLLM_BYTES, estimatedStartBytes: 24 * GIB },
    {
      ...base,
      id: "sglang",
      containerName: "rantai-sglang",
      running: false,
      state: "exited",
      image: null,
      memoryBytes: 0,
      estimatedStartBytes: 20 * GIB,
      startViolations: [
        {
          code: "memory_low",
          message: "Starting SGLang needs about 20.0 GiB, but only 14.0 GiB is free above the 8.0 GiB safety buffer. Stop another engine first.",
        },
      ],
    },
    { ...base, id: "peregrine", containerName: "rantai-peregrine", running: false, state: "exited", image: null, memoryBytes: 0, estimatedStartBytes: 2 * GIB, cpuLimitCores: 8 },
  ];
}

function speech(): SpeechServiceStatus[] {
  return [
    {
      id: "asr",
      label: "Speech recognition",
      containerName: "rantai-asr",
      exists: true,
      running: true,
      state: "running",
      image: null,
      memoryBytes: ASR_LIVE_BYTES,
      reservedBytes: ASR_RESERVED_BYTES,
      gpuUtil: 0.05,
      model: DEMO_ASR_MODEL_PATH,
      servedName: DEMO_ASR_SERVED,
    },
    {
      id: "tts",
      label: "Text to speech",
      containerName: "rantai-tts",
      exists: true,
      running: true,
      state: "running",
      image: null,
      memoryBytes: TTS_LIVE_BYTES,
      reservedBytes: TTS_RESERVED_BYTES,
      gpuUtil: null,
      model: DEMO_TTS_MODEL_PATH,
      servedName: DEMO_TTS_SERVED[1],
    },
  ];
}

export function demoCapacity(): HostCapacity {
  const sp = speech();
  const speechBytes = sp.reduce((sum, s) => sum + Math.max(s.memoryBytes, s.reservedBytes), 0);
  const enginesBytes = engines().reduce((sum, e) => sum + e.memoryBytes, 0) + speechBytes;
  const usedBytes = TOTAL_BYTES - AVAILABLE_BYTES;
  return {
    ts: new Date().toISOString(),
    memory: {
      totalBytes: TOTAL_BYTES,
      availableBytes: AVAILABLE_BYTES,
      usedBytes,
      reservedBufferBytes: BUFFER_BYTES,
      allocatableBytes: Math.max(0, AVAILABLE_BYTES - BUFFER_BYTES),
      enginesMemoryBytes: enginesBytes,
      speechMemoryBytes: speechBytes,
      otherHostMemoryBytes: Math.max(0, usedBytes - enginesBytes),
    },
    cpu: { totalCores: 20, load1m: 1.2, load5m: 1.1, load15m: 0.9, allocatedEngineCores: 0, peregrineMaxCores: 8 },
    disk: { totalBytes: Math.round(3600 * GIB), freeBytes: Math.round(2100 * GIB), minFreeBytes: 20 * GIB, ok: true },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: engines(),
    speech: sp,
  };
}

const idleGpu = (engine: "vllm" | "sglang"): GpuEngineDeployStatus => ({
  engine,
  phase: "idle",
  message: null,
  error: null,
  startedAt: null,
  finishedAt: null,
  target: null,
  current: { baseModel: null, servedName: null, gpuUtil: null, maxModelLen: null, quant: null, image: null },
});

export function demoVllmStatus(): GpuEngineDeployStatus {
  return {
    ...idleGpu("vllm"),
    phase: "ready",
    message: "Ready",
    startedAt: START,
    finishedAt: READY,
    current: { baseModel: "aisingapore/Gemma-SEA-LION-v4-4B-VL", servedName: "base", gpuUtil: 0.7, maxModelLen: 8192, quant: "none", image: null },
  };
}

export function demoPeregrineStatus(): PeregrineDeployStatus {
  return {
    phase: "idle",
    message: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    target: null,
    current: { file: null, alias: null, threads: null, ctx: null, slots: null, image: null },
  };
}

export function demoBenchStatus(): PeregrineBenchStatus {
  return { phase: "idle", message: null, error: null, startedAt: null, finishedAt: null, target: null, result: null };
}

export function demoAsrStatus(): AsrDeployStatus {
  return {
    phase: "ready",
    message: "Ready",
    error: null,
    model: DEMO_ASR_MODEL_PATH,
    servedName: DEMO_ASR_SERVED,
    gpuUtil: 0.05,
    startedAt: START,
    finishedAt: READY,
    warmupMs: 59_497,
    container: { exists: true, running: true },
  };
}

export function demoTtsStatus(): TtsDeployStatus {
  return {
    phase: "ready",
    message: "Ready",
    error: null,
    models: [
      { model: "facebook/mms-tts-ind", servedName: DEMO_TTS_SERVED[0] },
      { model: DEMO_TTS_MODEL_PATH, servedName: DEMO_TTS_SERVED[1] },
    ],
    device: "cpu",
    startedAt: START,
    finishedAt: READY,
    container: { exists: true, running: true },
  };
}

/** The deployer's answer to one GET path, or null for a path the demo does not serve. */
export function demoDeployerGet(path: string): unknown | null {
  switch (path) {
    case "/capacity":
      return demoCapacity();
    case "/engines/vllm/status":
      return demoVllmStatus();
    case "/engines/sglang/status":
      return idleGpu("sglang");
    case "/engines/peregrine/status":
      return demoPeregrineStatus();
    case "/engines/peregrine/bench/status":
      return demoBenchStatus();
    case "/engines/asr/status":
      return demoAsrStatus();
    case "/engines/tts/status":
      return demoTtsStatus();
    case "/models/trained/speech":
      return { models: demoTrainedSpeechModels() };
    case "/models/trained/adapters":
      return { models: demoTrainedAdapters() };
    default:
      return null;
  }
}

/** Two LoRA adapters the Adapters tab can list (the jobs exist in the demo jobs list). */
export function demoTrainedAdapters() {
  const root = "/root/.transformerlab/orgs/demo/workspace/experiments/rantai-ft/jobs";
  const base = "aisingapore/Gemma-SEA-LION-v4-4B-VL";
  return [
    { jobId: "demo-t02", path: `${root}/demo-t02/models/ask-4b`, base },
    { jobId: "demo-t03", path: `${root}/demo-t03/models/practice-4b`, base },
  ];
}

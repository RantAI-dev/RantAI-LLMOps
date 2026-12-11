// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docker = vi.hoisted(() => ({
  dockerAvailable: vi.fn(() => true),
  dockerInfo: vi.fn(),
  dockerInspect: vi.fn(),
  dockerStats: vi.fn(),
  dockerStart: vi.fn(),
  dockerStop: vi.fn(),
}));

const fsMock = vi.hoisted(() => ({
  readFileSync: vi.fn(),
  statfsSync: vi.fn(),
}));

vi.mock("@/lib/docker-client", () => docker);
vi.mock("node:fs", async (orig) => {
  const actual = await orig<typeof import("node:fs")>();
  return {
    ...actual,
    default: { ...actual, ...fsMock },
    ...fsMock,
  };
});

import {
  _resetInFlightForTest,
  controlEngine,
  DeployerError,
  estimateStartBytes,
  evaluateStartGuardrails,
  extractContainerMemoryBytes,
  getHostCapacity,
  managedContainerName,
  parseProcMeminfo,
  readGuardrailConfig,
} from "@/lib/engine-deployer";
import { GIB } from "@/lib/engine-deployer-types";

function makeMeminfo(totalGiB: number, availGiB: number): string {
  return `MemTotal:       ${Math.round(totalGiB * 1024 * 1024)} kB\nMemFree:        1024 kB\nMemAvailable:   ${Math.round(availGiB * 1024 * 1024)} kB\n`;
}

function makeStatfs(totalGiB: number, freeGiB: number) {
  const bsize = 4096;
  return {
    bsize,
    blocks: Math.round((totalGiB * GIB) / bsize),
    bavail: Math.round((freeGiB * GIB) / bsize),
  };
}

describe("engine-deployer pure helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("parses /proc/meminfo MemTotal and MemAvailable accurately", () => {
    const parsed = parseProcMeminfo(makeMeminfo(128, 32));
    expect(parsed).toEqual({
      totalBytes: 128 * GIB,
      availableBytes: 32 * GIB,
    });
    expect(parseProcMeminfo("unrelated")).toBeNull();
  });

  it("extracts working-set memory by subtracting inactive_file cache", () => {
    expect(
      extractContainerMemoryBytes({
        memory_stats: { usage: 2 * GIB, stats: { inactive_file: 0.2 * GIB } },
      })
    ).toBeCloseTo(1.8 * GIB, -3);
    expect(extractContainerMemoryBytes(null)).toBe(0);
  });

  it("reads default safe guardrails (8 GiB RAM, 8 CPU Peregrine, 20 GiB disk)", () => {
    expect(readGuardrailConfig()).toEqual({
      minFreeMemoryGiB: 8,
      maxPeregrineCpus: 8,
      minFreeDiskGiB: 20,
    });
  });

  it("uses fixed allowlisted container names with server env overrides", () => {
    expect(managedContainerName("ollama")).toBe("ollama");
    expect(managedContainerName("peregrine")).toBe("rantai-peregrine");
    expect(managedContainerName("vllm")).toBe("rantai-vllm-managed");
    expect(managedContainerName("sglang")).toBe("rantai-sglang-managed");

    vi.stubEnv("PEREGRINE_CONTAINER_NAME", "custom-peregrine");
    expect(managedContainerName("peregrine")).toBe("custom-peregrine");
  });

  it("estimates startup memory per engine type", () => {
    expect(estimateStartBytes("ollama", null, 128 * GIB)).toBe(1 * GIB);
    expect(estimateStartBytes("peregrine", null, 128 * GIB)).toBe(2 * GIB);
    expect(
      estimateStartBytes("vllm", { Config: { Env: ["VLLM_GPU_UTIL=0.25"] } }, 100 * GIB)
    ).toBe(25 * GIB);
    expect(estimateStartBytes("sglang", null, 100 * GIB)).toBe(8 * GIB);
  });

  it("hard-blocks start when memory buffer, disk free, or Peregrine CPU cap is violated", () => {
    const guardrails = { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 };
    const v = evaluateStartGuardrails(
      { availableBytes: 9 * GIB, reservedBufferBytes: 8 * GIB, allocatableBytes: 1 * GIB },
      { freeBytes: 15 * GIB, minFreeBytes: 20 * GIB },
      guardrails,
      { id: "peregrine", estimatedStartBytes: 2 * GIB, cpuLimitCores: 12 }
    );
    expect(v.map((x) => x.code)).toEqual(["memory_low", "disk_low", "cpu_cap_exceeded"]);
  });

  it("allows start when all guardrails pass", () => {
    const guardrails = { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 };
    const v = evaluateStartGuardrails(
      { availableBytes: 30 * GIB, reservedBufferBytes: 8 * GIB, allocatableBytes: 22 * GIB },
      { freeBytes: 120 * GIB, minFreeBytes: 20 * GIB },
      guardrails,
      { id: "peregrine", estimatedStartBytes: 2 * GIB, cpuLimitCores: 6 }
    );
    expect(v).toEqual([]);
  });
});

describe("getHostCapacity & controlEngine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetInFlightForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerInfo.mockResolvedValue({ status: 200, text: "", json: { MemTotal: 128 * GIB, NCPU: 20 } });
    fsMock.readFileSync.mockReturnValue(makeMeminfo(128, 30));
    fsMock.statfsSync.mockReturnValue(makeStatfs(900, 140));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    _resetInFlightForTest();
  });

  function setupContainers(opts: {
    ollamaRunning?: boolean;
    peregrineRunning?: boolean;
    peregrineCpus?: number;
    vllmExists?: boolean;
  } = {}) {
    const { ollamaRunning = true, peregrineRunning = true, peregrineCpus = 6, vllmExists = false } = opts;
    docker.dockerInspect.mockImplementation(async (name: string) => {
      if (name === "ollama") {
        return {
          status: 200,
          text: "",
          json: {
            State: { Running: ollamaRunning, Status: ollamaRunning ? "running" : "exited" },
            Config: { Image: "ollama/ollama:latest" },
            HostConfig: {},
          },
        };
      }
      if (name === "rantai-peregrine") {
        return {
          status: 200,
          text: "",
          json: {
            State: { Running: peregrineRunning, Status: peregrineRunning ? "running" : "exited" },
            Config: { Image: "rantai-peregrine:v0.4.1" },
            HostConfig: { Memory: 8 * GIB, NanoCpus: peregrineCpus * 1e9 },
          },
        };
      }
      if (name === "rantai-vllm-managed" && vllmExists) {
        return {
          status: 200,
          text: "",
          json: {
            State: { Running: false, Status: "exited" },
            Config: { Image: "vllm/vllm-openai:latest", Env: ["VLLM_GPU_UTIL=0.25"] },
            HostConfig: {},
          },
        };
      }
      return { status: 404, text: "", json: null };
    });
    docker.dockerStats.mockImplementation(async (name: string) => {
      if (name === "ollama") return { status: 200, text: "", json: { memory_stats: { usage: 3 * GIB } } };
      if (name === "rantai-peregrine") return { status: 200, text: "", json: { memory_stats: { usage: 2 * GIB } } };
      return { status: 200, text: "", json: { memory_stats: { usage: 0 } } };
    });
  }

  it("computes host capacity, allocatable memory, otherHostMemory, and engine breakdown", async () => {
    setupContainers();
    const cap = await getHostCapacity();
    expect(cap.memory.totalBytes).toBe(128 * GIB);
    expect(cap.memory.availableBytes).toBe(30 * GIB);
    expect(cap.memory.reservedBufferBytes).toBe(8 * GIB);
    expect(cap.memory.allocatableBytes).toBe(22 * GIB);
    expect(cap.memory.enginesMemoryBytes).toBe(5 * GIB);
    expect(cap.memory.otherHostMemoryBytes).toBe(93 * GIB);
    expect(cap.cpu.totalCores).toBe(20);
    expect(cap.cpu.allocatedEngineCores).toBe(6);
    expect(cap.disk.ok).toBe(true);
    expect(cap.engines.map((e) => [e.id, e.exists, e.running])).toEqual([
      ["ollama", true, true],
      ["vllm", false, false],
      ["sglang", false, false],
      ["peregrine", true, true],
    ]);
  });

  /** Add a rantai-asr container (ASR_GPU_UTIL 0.05 by default) on top of setupContainers(). */
  function withAsr(opts: { running?: boolean; cgroupGiB?: number; gpuUtil?: string } = {}) {
    const { running = true, cgroupGiB = 0.4, gpuUtil = "0.05" } = opts;
    const inspect = docker.dockerInspect.getMockImplementation()!;
    const stats = docker.dockerStats.getMockImplementation()!;
    docker.dockerInspect.mockImplementation(async (name: string) =>
      name === "rantai-asr"
        ? {
            status: 200,
            text: "",
            json: {
              State: { Running: running, Status: running ? "running" : "exited" },
              Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: [`ASR_GPU_UTIL=${gpuUtil}`, "ASR_MODEL=openai/whisper-small", "ASR_SERVED_NAME=whisper-small"] },
              HostConfig: {},
            },
          }
        : inspect(name)
    );
    docker.dockerStats.mockImplementation(async (name: string) =>
      name === "rantai-asr" ? { status: 200, text: "", json: { memory_stats: { usage: cgroupGiB * GIB } } } : stats(name)
    );
  }

  it("capacity lists rantai-asr under speech, not engines", async () => {
    setupContainers();
    withAsr();
    const cap = await getHostCapacity();
    expect(cap.engines.map((e) => e.id)).toEqual(["ollama", "vllm", "sglang", "peregrine"]);
    expect(cap.speech!.map((x) => x.id)).toEqual(["asr", "tts"]);
    expect(cap.speech![0]).toMatchObject({
      id: "asr",
      label: "Speech recognition",
      containerName: "rantai-asr",
      exists: true,
      running: true,
      state: "running",
      gpuUtil: 0.05,
      model: "openai/whisper-small",
      servedName: "whisper-small",
    });
  });

  /** Add a rantai-tts container capped at `limitGiB` (cgroup memory limit) on top of setupContainers(). */
  function withTts(opts: { running?: boolean; cgroupGiB?: number; limitGiB?: number } = {}) {
    const { running = true, cgroupGiB = 0.9, limitGiB = 4 } = opts;
    const inspect = docker.dockerInspect.getMockImplementation()!;
    const stats = docker.dockerStats.getMockImplementation()!;
    const models = JSON.stringify([{ name: "mms-tts-ind", path: "facebook/mms-tts-ind" }]);
    docker.dockerInspect.mockImplementation(async (name: string) =>
      name === "rantai-tts"
        ? {
            status: 200,
            text: "",
            json: {
              State: { Running: running, Status: running ? "running" : "exited" },
              Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: [`TTS_MODELS=${models}`, "TTS_DEVICE=cpu"] },
              HostConfig: { Memory: limitGiB * GIB, NanoCpus: 4e9 },
            },
          }
        : inspect(name)
    );
    docker.dockerStats.mockImplementation(async (name: string) =>
      name === "rantai-tts" ? { status: 200, text: "", json: { memory_stats: { usage: cgroupGiB * GIB } } } : stats(name)
    );
  }

  it("capacity lists rantai-tts as a speech service", async () => {
    setupContainers();
    withTts();
    const cap = await getHostCapacity();
    expect(cap.speech!.find((x) => x.id === "tts")).toMatchObject({
      id: "tts",
      label: "Text to speech",
      containerName: "rantai-tts",
      exists: true,
      running: true,
      gpuUtil: null,
      model: "facebook/mms-tts-ind",
      servedName: "mms-tts-ind",
      reservedBytes: 4 * GIB,
    });
    // reserved (the 4 GiB cgroup limit) is larger than what it uses now
    expect(cap.memory.speechMemoryBytes).toBe(4 * GIB);
    expect(cap.engines.map((e) => e.id)).toEqual(["ollama", "vllm", "sglang", "peregrine"]);
  });

  it("speech memory adds both services, and a stopped or missing rantai-tts adds nothing", async () => {
    setupContainers();
    withAsr({ cgroupGiB: 0.4 });
    const asrOnly = (await getHostCapacity()).memory.speechMemoryBytes!;
    withTts({ cgroupGiB: 6 }); // the cgroup is bigger than the 4 GiB limit it was given
    expect((await getHostCapacity()).memory.speechMemoryBytes).toBe(asrOnly + 6 * GIB);
    withTts({ running: false });
    const stopped = await getHostCapacity();
    expect(stopped.speech!.find((x) => x.id === "tts")).toMatchObject({ exists: true, running: false, memoryBytes: 0 });
    expect(stopped.memory.speechMemoryBytes).toBe(asrOnly);
  });

  it("speech memory is the larger of cgroup and reservation", async () => {
    setupContainers();
    withAsr({ cgroupGiB: 0.4 }); // reservation: 0.05 x 128 GiB + 1 GiB = 7.4 GiB
    let cap = await getHostCapacity();
    expect(cap.speech![0]!.memoryBytes).toBeCloseTo(0.4 * GIB, -3);
    expect(cap.speech![0]!.reservedBytes).toBe(Math.ceil(0.05 * 128 * GIB + GIB));
    expect(cap.memory.speechMemoryBytes).toBe(cap.speech![0]!.reservedBytes);
    withAsr({ cgroupGiB: 9 }); // the cgroup is bigger than the reservation
    cap = await getHostCapacity();
    expect(cap.memory.speechMemoryBytes).toBe(9 * GIB);
  });

  it("engines memory includes speech", async () => {
    setupContainers();
    const before = await getHostCapacity();
    withAsr({ cgroupGiB: 0.4 });
    const after = await getHostCapacity();
    expect(after.memory.enginesMemoryBytes).toBe(before.memory.enginesMemoryBytes + after.memory.speechMemoryBytes!);
    expect(after.memory.otherHostMemoryBytes).toBe(before.memory.otherHostMemoryBytes - after.memory.speechMemoryBytes!);
  });

  it("a stopped rantai-asr adds nothing to memory", async () => {
    setupContainers();
    withAsr({ running: false });
    const cap = await getHostCapacity();
    expect(cap.speech![0]).toMatchObject({ exists: true, running: false, memoryBytes: 0 });
    expect(cap.memory.speechMemoryBytes).toBe(0);
  });

  it("a missing rantai-asr gives exists false and adds nothing", async () => {
    setupContainers();
    const cap = await getHostCapacity();
    expect(cap.speech![0]).toMatchObject({ id: "asr", exists: false, running: false, state: "missing", memoryBytes: 0, reservedBytes: 0 });
    expect(cap.speech![1]).toMatchObject({ id: "tts", exists: false, running: false, state: "missing", memoryBytes: 0, reservedBytes: 0 });
    expect(cap.memory.speechMemoryBytes).toBe(0);
    expect(cap.memory.enginesMemoryBytes).toBe(5 * GIB);
  });

  it("uses ASR_CONTAINER_NAME when it is set", async () => {
    vi.stubEnv("ASR_CONTAINER_NAME", "my-asr");
    setupContainers();
    await getHostCapacity();
    expect(docker.dockerInspect).toHaveBeenCalledWith("my-asr");
  });

  it("stops a running allowlisted engine and returns refreshed capacity", async () => {
    setupContainers({ peregrineRunning: true });
    docker.dockerStop.mockImplementation(async () => {
      setupContainers({ peregrineRunning: false });
      return { status: 204, text: "", json: null };
    });

    const res = await controlEngine("peregrine", "stop");
    expect(docker.dockerStop).toHaveBeenCalledWith("rantai-peregrine", 20);
    expect(res.ok).toBe(true);
    expect(res.alreadyInState).toBe(false);
    expect(res.capacity.engines.find((e) => e.id === "peregrine")?.running).toBe(false);
  });

  it("hard-blocks starting an engine when memory headroom is below the 8 GiB buffer", async () => {
    fsMock.readFileSync.mockReturnValue(makeMeminfo(128, 9)); // only 1 GiB allocatable
    setupContainers({ peregrineRunning: false }); // needs ~2 GiB

    await expect(controlEngine("peregrine", "start")).rejects.toMatchObject({
      status: 409,
      violations: [expect.objectContaining({ code: "memory_low" })],
    });
    expect(docker.dockerStart).not.toHaveBeenCalled();
  });

  it("hard-blocks starting Peregrine when container CPU limit exceeds 8 cores", async () => {
    setupContainers({ peregrineRunning: false, peregrineCpus: 12 });

    await expect(controlEngine("peregrine", "start")).rejects.toMatchObject({
      status: 409,
      violations: [expect.objectContaining({ code: "cpu_cap_exceeded" })],
    });
    expect(docker.dockerStart).not.toHaveBeenCalled();
  });

  it("starts a stopped engine when all guardrails pass", async () => {
    setupContainers({ peregrineRunning: false, peregrineCpus: 6 });
    docker.dockerStart.mockImplementation(async () => {
      setupContainers({ peregrineRunning: true, peregrineCpus: 6 });
      return { status: 204, text: "", json: null };
    });

    const res = await controlEngine("peregrine", "start");
    expect(docker.dockerStart).toHaveBeenCalledWith("rantai-peregrine");
    expect(res.ok).toBe(true);
    expect(res.alreadyInState).toBe(false);
  });

  it("returns 404 when trying to control a missing container", async () => {
    setupContainers({ vllmExists: false });
    await expect(controlEngine("vllm", "start")).rejects.toMatchObject({ status: 404 });
    expect(docker.dockerStart).not.toHaveBeenCalled();
  });

  it("rejects concurrent engine control operations with 409 mutex error", async () => {
    setupContainers({ peregrineRunning: true });
    let releaseStop!: () => void;
    docker.dockerStop.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseStop = () => resolve({ status: 204, text: "", json: null });
        })
    );

    const first = controlEngine("peregrine", "stop");
    await new Promise((r) => setTimeout(r, 10));
    await expect(controlEngine("ollama", "stop")).rejects.toBeInstanceOf(DeployerError);
    await expect(controlEngine("ollama", "stop")).rejects.toMatchObject({ status: 409 });

    releaseStop();
    await first;
  });
});

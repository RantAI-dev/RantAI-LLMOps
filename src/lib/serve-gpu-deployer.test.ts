// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docker = vi.hoisted(() => ({
  dockerAvailable: vi.fn(() => true),
  dockerCreate: vi.fn(),
  dockerInspect: vi.fn(),
  dockerInspectImage: vi.fn(),
  dockerLogs: vi.fn(),
  dockerPull: vi.fn(),
  dockerRemove: vi.fn(),
  dockerRename: vi.fn(),
  dockerStart: vi.fn(),
  dockerStop: vi.fn(),
  dockerUpdate: vi.fn(),
}));

const capMock = vi.hoisted(() => ({
  getHostCapacity: vi.fn(),
}));

vi.mock("@/lib/docker-client", () => docker);
vi.mock("@/lib/engine-deployer", async (orig) => {
  const actual = await orig<typeof import("@/lib/engine-deployer")>();
  return { ...actual, getHostCapacity: capMock.getHostCapacity };
});

import { _resetInFlightForTest } from "@/lib/engine-deployer";
import { estimateGpuEngineMemoryBytes, GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  _resetGpuDeployForTest,
  evaluateGpuDeployGuardrails,
  getGpuDeployStatus,
  parseGpuContainerEnv,
  parseGpuDeployRequest,
  startGpuEngineDeploy,
} from "@/lib/serve-gpu-deployer";

function makeCapacity(overrides: {
  totalGiB?: number;
  availableGiB?: number;
  diskFreeGiB?: number;
  vllmRunning?: boolean;
  vllmMemGiB?: number;
} = {}): HostCapacity {
  const total = (overrides.totalGiB ?? 120) * GIB;
  const avail = (overrides.availableGiB ?? 30) * GIB;
  const vllmMem = (overrides.vllmMemGiB ?? 12) * GIB;
  const diskFree = (overrides.diskFreeGiB ?? 130) * GIB;
  return {
    ts: "2026-12-04T00:00:00Z",
    memory: {
      totalBytes: total,
      availableBytes: avail,
      usedBytes: total - avail,
      reservedBufferBytes: 8 * GIB,
      allocatableBytes: Math.max(0, avail - 8 * GIB),
      enginesMemoryBytes: overrides.vllmRunning ? vllmMem : 0,
      otherHostMemoryBytes: total - avail - (overrides.vllmRunning ? vllmMem : 0),
    },
    cpu: { totalCores: 20, load1m: 0.5, load5m: 0.5, load15m: 0.5, allocatedEngineCores: 6, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: diskFree, minFreeBytes: 20 * GIB, ok: diskFree >= 20 * GIB },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [
      {
        id: "vllm",
        containerName: "rantai-vllm-managed",
        exists: Boolean(overrides.vllmRunning),
        running: Boolean(overrides.vllmRunning),
        state: overrides.vllmRunning ? "running" : "missing",
        image: overrides.vllmRunning ? "vllm/vllm-openai:cu130-nightly" : null,
        memoryBytes: overrides.vllmRunning ? vllmMem : 0,
        memoryLimitBytes: null,
        cpuLimitCores: null,
        estimatedStartBytes: 8 * GIB,
        startViolations: [],
      },
      {
        id: "sglang",
        containerName: "rantai-sglang-managed",
        exists: false,
        running: false,
        state: "missing",
        image: null,
        memoryBytes: 0,
        memoryLimitBytes: null,
        cpuLimitCores: null,
        estimatedStartBytes: 8 * GIB,
        startViolations: [],
      },
    ],
  };
}

describe("serve-gpu-deployer pure helpers", () => {
  it("parses vLLM and SGLang container env vars", () => {
    expect(
      parseGpuContainerEnv(
        "vllm",
        ["VLLM_MODEL=Qwen/Qwen2.5-0.5B-Instruct", "VLLM_SERVED_NAME=base", "VLLM_GPU_UTIL=0.14", "VLLM_MAX_MODEL_LEN=4096"],
        "vllm/vllm-openai:cu130-nightly"
      )
    ).toEqual({
      baseModel: "Qwen/Qwen2.5-0.5B-Instruct",
      servedName: "base",
      gpuUtil: 0.14,
      maxModelLen: 4096,
      quant: null,
      image: "vllm/vllm-openai:cu130-nightly",
    });

    expect(
      parseGpuContainerEnv(
        "sglang",
        ["SGLANG_MODEL=Qwen/Qwen3-1.7B", "SGLANG_SERVED_NAME=q3", "SGLANG_MEM_FRACTION=0.45", "SGLANG_CONTEXT_LENGTH=8192", "SGLANG_QUANT=fp8"],
        "lmsysorg/sglang:v0.5.23-cu130"
      )
    ).toEqual({
      baseModel: "Qwen/Qwen3-1.7B",
      servedName: "q3",
      gpuUtil: 0.45,
      maxModelLen: 8192,
      quant: "fp8",
      image: "lmsysorg/sglang:v0.5.23-cu130",
    });
  });

  it("validates request inputs and rejects unsafe repo/servedName/quant", () => {
    expect(() => parseGpuDeployRequest("vllm", { baseModel: "not a repo" })).toThrow(/baseModel/);
    expect(() => parseGpuDeployRequest("sglang", { baseModel: "Qwen/Qwen3-1.7B", servedName: "bad:colon" })).toThrow(/servedName/);
    expect(() => parseGpuDeployRequest("vllm", { baseModel: "Qwen/Qwen3-1.7B", gpuUtil: 0.99 })).toThrow(/gpuUtil/);
    expect(() => parseGpuDeployRequest("vllm", { baseModel: "Qwen/Qwen3-1.7B", quant: "weird" })).toThrow(/quant/);

    const ok = parseGpuDeployRequest("vllm", { baseModel: "Qwen/Qwen2.5-0.5B-Instruct", gpuUtil: 0.12, maxModelLen: 4096 });
    expect(ok.servedName).toBe("base");
    expect(ok.gpuUtil).toBe(0.12);
  });

  it("enforces 8 GiB unified memory buffer and weight floor for vLLM & SGLang", () => {
    const cap = makeCapacity({ totalGiB: 120, availableGiB: 30, diskFreeGiB: 130 }); // 22 GiB allocatable
    // vLLM 0.14 * 120 GiB = 16.8 GiB -> fits within 22 GiB
    const fits = evaluateGpuDeployGuardrails(cap, { engine: "vllm", gpuUtil: 0.14, quant: "", estimatedParamsBillions: 1.5 });
    expect(fits.violations).toEqual([]);
    expect(fits.estimatedRamBytes).toBe(
      estimateGpuEngineMemoryBytes({
        engine: "vllm",
        gpuUtil: 0.14,
        totalHostBytes: 120 * GIB,
        effectiveAvailableBytes: 30 * GIB,
        quant: "",
        estimatedParamsBillions: 1.5,
      })
    );

    // vLLM 0.30 * 120 GiB = 36 GiB -> exceeds 22 GiB allocatable -> blocked!
    const blockedUtil = evaluateGpuDeployGuardrails(cap, { engine: "vllm", gpuUtil: 0.3, quant: "", estimatedParamsBillions: 1.5 });
    expect(blockedUtil.violations.map((v) => v.code)).toEqual(["memory_low"]);

    // Weight floor: 14B bf16 needs ~31.6 GiB even if gpuUtil is low -> blocked!
    const blockedWeights = evaluateGpuDeployGuardrails(cap, { engine: "vllm", gpuUtil: 0.1, quant: "", estimatedParamsBillions: 14 });
    expect(blockedWeights.violations.map((v) => v.code)).toEqual(["memory_low"]);

    // Disk low guardrail
    const capLowDisk = makeCapacity({ totalGiB: 120, availableGiB: 30, diskFreeGiB: 10 });
    const blockedDisk = evaluateGpuDeployGuardrails(capLowDisk, { engine: "vllm", gpuUtil: 0.12, quant: "", estimatedParamsBillions: 0.5 });
    expect(blockedDisk.violations.map((v) => v.code)).toEqual(["disk_low"]);
  });
});

describe("startGpuEngineDeploy workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetInFlightForTest();
    _resetGpuDeployForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerInspectImage.mockResolvedValue({ status: 200, text: "", json: {} });
    docker.dockerInspect.mockResolvedValue({ status: 404, text: "", json: null });
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerStop.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerRename.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "vllm-id" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerUpdate.mockResolvedValue({ status: 200, text: "", json: null });
    capMock.getHostCapacity.mockResolvedValue(makeCapacity());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    _resetInFlightForTest();
    _resetGpuDeployForTest();
  });

  it("skips dockerPull when image is already cached, creates container with vllm8b alias, and marks ready on /v1/models", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ id: "base" }] })));

    const st = await startGpuEngineDeploy("vllm", {
      baseModel: "Qwen/Qwen2.5-0.5B-Instruct",
      servedName: "base",
      gpuUtil: 0.12,
      maxModelLen: 4096,
    });
    expect(st.phase).toBe("recreating");

    await new Promise((r) => setTimeout(r, 50));
    const done = await getGpuDeployStatus("vllm");
    expect(done.phase).toBe("ready");
    expect(docker.dockerPull).not.toHaveBeenCalled();
    const createArgs = docker.dockerCreate.mock.calls[0];
    expect(createArgs[0]).toBe("rantai-vllm-managed");
    expect(createArgs[1].Env).toContain("VLLM_ENABLE_CUDA_COMPATIBILITY=0");
    expect(createArgs[1].HostConfig.RestartPolicy).toEqual({ Name: "no" });
    expect(createArgs[1].NetworkingConfig.EndpointsConfig["rantai-llmops_llmops"].Aliases).toContain("vllm8b");
    expect(docker.dockerUpdate).toHaveBeenCalledWith("rantai-vllm-managed", {
      RestartPolicy: { Name: "unless-stopped" },
    });
  });

  it("fails fast and rolls back to prev container when new container exits early", async () => {
    let startedNew = false;
    docker.dockerStart.mockImplementation(async () => {
      startedNew = true;
      return { status: 204, text: "", json: null };
    });
    docker.dockerInspect.mockImplementation(async () => {
      if (startedNew) {
        return { status: 200, text: "", json: { State: { Status: "exited", ExitCode: 1 }, Config: { Env: [] } } };
      }
      return {
        status: 200,
        text: "",
        json: {
          Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: ["VLLM_MODEL=old/model"] },
          NetworkSettings: { Networks: { "rantai-llmops_llmops": { Aliases: ["vllm8b"] } } },
        },
      };
    });
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "CUDA OOM", json: null });

    await startGpuEngineDeploy("vllm", {
      baseModel: "Qwen/Qwen2.5-0.5B-Instruct",
      gpuUtil: 0.12,
    });

    await new Promise((r) => setTimeout(r, 80));
    const done = await getGpuDeployStatus("vllm");
    expect(done.phase).toBe("error");
    expect(done.error).toMatch(/exited early.*CUDA OOM/);
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-vllm-managed-prev", "rantai-vllm-managed");
  });
});

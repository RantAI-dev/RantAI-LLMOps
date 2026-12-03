// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docker = vi.hoisted(() => ({
  dockerAvailable: vi.fn(() => true),
  dockerCreate: vi.fn(),
  dockerInspect: vi.fn(),
  dockerLogs: vi.fn(),
  dockerPull: vi.fn(),
  dockerRemove: vi.fn(),
  dockerRename: vi.fn(),
  dockerStart: vi.fn(),
  dockerStop: vi.fn(),
  dockerWait: vi.fn(),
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
import { defaultPeregrineAlias, estimatePeregrineMemoryBytes, GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  _resetPeregrineDeployForTest,
  evaluatePeregrineDeployGuardrails,
  getPeregrineDeployStatus,
  parsePeregrineCmd,
  parsePeregrineDeployRequest,
  startPeregrineDeploy,
} from "@/lib/serve-peregrine-deployer";

function makeCapacity(overrides: {
  availableGiB?: number;
  diskFreeGiB?: number;
  peregrineRunning?: boolean;
  peregrineMemGiB?: number;
} = {}): HostCapacity {
  const avail = (overrides.availableGiB ?? 25) * GIB;
  const pgMem = (overrides.peregrineMemGiB ?? 2) * GIB;
  const diskFree = (overrides.diskFreeGiB ?? 120) * GIB;
  return {
    ts: "2026-12-04T00:00:00Z",
    memory: {
      totalBytes: 128 * GIB,
      availableBytes: avail,
      usedBytes: 128 * GIB - avail,
      reservedBufferBytes: 8 * GIB,
      allocatableBytes: Math.max(0, avail - 8 * GIB),
      enginesMemoryBytes: overrides.peregrineRunning ? pgMem : 0,
      otherHostMemoryBytes: 128 * GIB - avail - (overrides.peregrineRunning ? pgMem : 0),
    },
    cpu: { totalCores: 20, load1m: 0.5, load5m: 0.5, load15m: 0.5, allocatedEngineCores: 6, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: diskFree, minFreeBytes: 20 * GIB, ok: diskFree >= 20 * GIB },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [
      {
        id: "peregrine",
        containerName: "rantai-peregrine",
        exists: true,
        running: overrides.peregrineRunning ?? true,
        state: overrides.peregrineRunning === false ? "exited" : "running",
        image: "rantai-peregrine:v0.4.1",
        memoryBytes: overrides.peregrineRunning === false ? 0 : pgMem,
        memoryLimitBytes: 8 * GIB,
        cpuLimitCores: 6,
        estimatedStartBytes: 2 * GIB,
        startViolations: [],
      },
    ],
  };
}

describe("serve-peregrine-deployer pure helpers", () => {
  it("parses Peregrine container Cmd flags", () => {
    expect(
      parsePeregrineCmd(
        ["-m", "/home/nonroot/models/Qwen3-1.7B-Q4_K_M.gguf", "--alias", "qwen3-1.7b", "-t", "6", "-c", "8192", "--slots", "4"],
        "rantai-peregrine:v0.4.1"
      )
    ).toEqual({
      file: "Qwen3-1.7B-Q4_K_M.gguf",
      alias: "qwen3-1.7b",
      threads: 6,
      ctx: 8192,
      slots: 4,
      image: "rantai-peregrine:v0.4.1",
    });
  });

  it("derives clean aliases and rejects unsafe repo/file inputs", () => {
    expect(defaultPeregrineAlias("Qwen3-1.7B-Q4_K_M.gguf")).toBe("qwen3-1.7b");
    expect(defaultPeregrineAlias("sub/Qwen2.5-0.5B-Instruct-Q8_0.gguf")).toBe("qwen2.5-0.5b-instruct");

    expect(() => parsePeregrineDeployRequest({ hfRepo: "bad repo", hfFile: "x.gguf" })).toThrow(/hfRepo/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "../etc/passwd.gguf" })).toThrow(/hfFile/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "model.safetensors" })).toThrow(/hfFile/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "m.gguf", alias: "bad alias!" })).toThrow(/alias/);

    const ok = parsePeregrineDeployRequest({
      hfRepo: "unsloth/Qwen3-1.7B-GGUF",
      hfFile: "Qwen3-1.7B-Q4_K_M.gguf",
      threads: 6,
      ctx: 8192,
      slots: 4,
      fileSizeBytes: 1.1 * GIB,
    });
    expect(ok.alias).toBe("qwen3-1.7b");
    expect(ok.localFileName).toBe("Qwen3-1.7B-Q4_K_M.gguf");
  });

  it("evaluates RAM (counting freed current Peregrine RAM), disk, and CPU guardrails", () => {
    // 10 GiB available + 2 GiB currently used by Peregrine = 12 GiB effective -> 4 GiB allocatable above 8 GiB buffer
    const cap = makeCapacity({ availableGiB: 10, peregrineRunning: true, peregrineMemGiB: 2, diskFreeGiB: 25 });
    const fits = evaluatePeregrineDeployGuardrails(cap, { threads: 6, ctx: 8192, slots: 4 }, 2 * GIB);
    expect(fits.violations).toEqual([]);
    expect(fits.estimatedRamBytes).toBe(estimatePeregrineMemoryBytes(2 * GIB, 8192, 4));

    // Violates all three: 12 threads (>8), 6 GiB file (~8.3 GiB RAM > 4 GiB allocatable), 25 - 6 = 19 GiB disk (<20)
    const blocked = evaluatePeregrineDeployGuardrails(cap, { threads: 12, ctx: 8192, slots: 4 }, 6 * GIB);
    expect(blocked.violations.map((v) => v.code)).toEqual(["cpu_cap_exceeded", "memory_low", "disk_low"]);
  });
});

describe("startPeregrineDeploy workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetInFlightForTest();
    _resetPeregrineDeployForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerStop.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerRename.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "new-id" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerWait.mockResolvedValue({ status: 200, text: "", json: { StatusCode: 0 } });
    docker.dockerInspect.mockResolvedValue({
      status: 200,
      text: "",
      json: {
        Config: { Image: "rantai-peregrine:v0.4.1", Cmd: ["-m", "/home/nonroot/models/old.gguf", "--alias", "old"] },
        Mounts: [{ Type: "volume", Name: "rantai-llmops_peregrine_home", Destination: "/home/nonroot" }],
        NetworkSettings: { Networks: { "rantai-llmops_llmops": { Aliases: ["peregrine"] } } },
      },
    });
    capMock.getHostCapacity.mockResolvedValue(makeCapacity());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    _resetInFlightForTest();
    _resetPeregrineDeployForTest();
  });

  it("synchronously rejects with 409 when guardrails fail before starting fetch", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ availableGiB: 9, peregrineRunning: false }));
    await expect(
      startPeregrineDeploy({
        hfRepo: "unsloth/Qwen3-4B-GGUF",
        hfFile: "Qwen3-4B-Q4_K_M.gguf",
        threads: 6,
        fileSizeBytes: 2.5 * GIB,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(docker.dockerCreate).not.toHaveBeenCalled();
  });

  it("fetches GGUF, swaps rantai-peregrine, verifies /health, and marks ready", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok", { status: 200 })));

    const initial = await startPeregrineDeploy({
      hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
      hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
      alias: "qwen2.5-0.5b",
      threads: 4,
      ctx: 4096,
      slots: 2,
      fileSizeBytes: 0.4 * GIB,
    });
    expect(initial.phase).toBe("fetching");

    // Let background swap finish
    await new Promise((r) => setTimeout(r, 50));
    const finalStatus = await getPeregrineDeployStatus();
    expect(finalStatus.phase).toBe("ready");
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-peregrine", "rantai-peregrine-prev");
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-peregrine-prev");
  });

  it("automatically rolls back to rantai-peregrine-prev if the new container fails to start", async () => {
    docker.dockerStart
      .mockResolvedValueOnce({ status: 204, text: "", json: null }) // fetcher start
      .mockResolvedValueOnce({ status: 500, text: "boom", json: null }) // new peregrine fails
      .mockResolvedValueOnce({ status: 204, text: "", json: null }); // rollback prev start

    await startPeregrineDeploy({
      hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
      hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
      threads: 4,
      fileSizeBytes: 0.4 * GIB,
    });

    await new Promise((r) => setTimeout(r, 50));
    const finalStatus = await getPeregrineDeployStatus();
    expect(finalStatus.phase).toBe("error");
    expect(finalStatus.error).toMatch(/Failed to start/);
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-peregrine-prev", "rantai-peregrine");
  });
});

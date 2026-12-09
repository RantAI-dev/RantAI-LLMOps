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
  dockerStats: vi.fn(),
  dockerStop: vi.fn(),
  dockerWait: vi.fn(),
}));
const capMock = vi.hoisted(() => ({ getHostCapacity: vi.fn() }));

vi.mock("@/lib/docker-client", () => docker);
vi.mock("@/lib/engine-deployer", async (orig) => {
  const actual = await orig<typeof import("@/lib/engine-deployer")>();
  return { ...actual, getHostCapacity: capMock.getHostCapacity };
});

import { acquireEngineOp, _resetInFlightForTest } from "@/lib/engine-deployer";
import { GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  _resetPeregrineBenchForTest,
  evaluatePeregrineBenchGuardrails,
  getPeregrineBenchStatus,
  parsePeregrineBenchRequest,
  startPeregrineBench,
} from "@/lib/serve-peregrine-bench";

const BENCH_JSON = JSON.stringify(
  {
    model: "/home/nonroot/models/qwen3-1.7b-Q4_K_M.gguf",
    simd_tier: "neon-i8mm",
    config: { threads: 4 },
    prefill_tok_s: 300.5,
    decode_tok_s: 22.25,
    prompt_tokens: 512,
    tokens: 128,
    prefill_s: 1.7,
    decode_s: 5.75,
  },
  null,
  2
);

function makeCapacity(o: { availableGiB?: number; diskFreeGiB?: number } = {}): HostCapacity {
  const avail = (o.availableGiB ?? 40) * GIB;
  const disk = (o.diskFreeGiB ?? 120) * GIB;
  return {
    ts: "2026-12-09T00:00:00Z",
    memory: { totalBytes: 128 * GIB, availableBytes: avail, usedBytes: 128 * GIB - avail, reservedBufferBytes: 8 * GIB, allocatableBytes: Math.max(0, avail - 8 * GIB), enginesMemoryBytes: 0, otherHostMemoryBytes: 0 },
    cpu: { totalCores: 20, load1m: 0.5, load5m: 0.5, load15m: 0.5, allocatedEngineCores: 6, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: disk, minFreeBytes: 20 * GIB, ok: disk >= 20 * GIB },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [],
  } as unknown as HostCapacity;
}

const settle = async (phase = "done", ms = 3000) => {
  const until = Date.now() + ms;
  while (Date.now() < until && !["done", "failed"].includes(getPeregrineBenchStatus().phase)) await new Promise((r) => setTimeout(r, 5));
  expect(getPeregrineBenchStatus().phase).toBe(phase);
};

describe("parsePeregrineBenchRequest", () => {
  it("applies the defaults and keeps a valid hf request", () => {
    expect(parsePeregrineBenchRequest({ source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfFile: "q.gguf" })).toMatchObject({
      source: "hf",
      threads: null,
      promptTokens: 512,
      tokens: 128,
      fileSizeBytes: null,
    });
    expect(parsePeregrineBenchRequest({ source: "served", threads: 4, promptTokens: 32, tokens: 16 })).toMatchObject({ source: "served", threads: 4, promptTokens: 32, tokens: 16 });
    expect(parsePeregrineBenchRequest({ source: "finetune", fineTuneTag: "rantai-ask-ab12cd34", quant: "q4_k_m" })).toMatchObject({ fineTuneTag: "rantai-ask-ab12cd34", quant: "q4_k_m" });
  });

  it("rejects bad sources, names, quants and out-of-range numbers with 400", () => {
    const bad = [
      null,
      { source: "other" },
      { source: "hf", hfRepo: "no-slash", hfFile: "q.gguf" },
      { source: "hf", hfRepo: "a/b", hfFile: "../q.gguf" },
      { source: "hf", hfRepo: "a/b", hfFile: "/abs/q.gguf" },
      { source: "hf", hfRepo: "a/b", hfFile: "q.bin" },
      { source: "hf", hfRepo: "a/b", hfFile: "dir/we ird.gguf" },
      { source: "finetune", fineTuneTag: "../x", quant: "q4_k_m" },
      { source: "finetune", fineTuneTag: "rantai-ask-ab12cd34", quant: "q2_k" },
      { source: "finetune", fineTuneTag: "rantai-ask-ab12cd34" },
      { source: "served", threads: 0 },
      { source: "served", threads: 65 },
      { source: "served", threads: 2.5 },
      { source: "served", promptTokens: 31 },
      { source: "served", promptTokens: 4097 },
      { source: "served", tokens: 15 },
      { source: "served", tokens: 513 },
      { source: "served", fileSizeBytes: -1 },
    ];
    for (const b of bad) expect(() => parsePeregrineBenchRequest(b), JSON.stringify(b)).toThrowError(expect.objectContaining({ status: 400 }));
  });
});

describe("evaluatePeregrineBenchGuardrails", () => {
  const req = { threads: 4, promptTokens: 512, tokens: 128 };
  it("passes a small model with room", () => {
    expect(evaluatePeregrineBenchGuardrails(makeCapacity(), req, 1 * GIB, true).violations).toEqual([]);
  });
  it("refuses when RAM would dip into the 8 GiB buffer, when threads exceed the cap, and when a download leaves too little disk", () => {
    expect(evaluatePeregrineBenchGuardrails(makeCapacity({ availableGiB: 9 }), req, 4 * GIB, false).violations.map((v) => v.code)).toEqual(["memory_low"]);
    expect(evaluatePeregrineBenchGuardrails(makeCapacity(), { ...req, threads: 9 }, 1 * GIB, false).violations.map((v) => v.code)).toEqual(["cpu_cap_exceeded"]);
    expect(evaluatePeregrineBenchGuardrails(makeCapacity({ diskFreeGiB: 21 }), req, 2 * GIB, true).violations.map((v) => v.code)).toEqual(["disk_low"]);
  });
  it("ignores disk when the file is already on the volume", () => {
    expect(evaluatePeregrineBenchGuardrails(makeCapacity({ diskFreeGiB: 21 }), req, 2 * GIB, false).violations).toEqual([]);
  });
});

describe("startPeregrineBench workflow", () => {
  let waitMs = 0;
  let statSizeLine = "SIZE 419430400";
  let statExit = 0;
  let benchExit = 0;
  let benchLog = BENCH_JSON;
  let probeLine = "FILE rantai-ask-ab12cd34.q4_k_m.gguf 1073741824";
  let probeExit = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetInFlightForTest();
    _resetPeregrineBenchForTest();
    waitMs = 0;
    statSizeLine = "SIZE 419430400";
    statExit = 0;
    benchExit = 0;
    benchLog = BENCH_JSON;
    probeLine = "FILE rantai-ask-ab12cd34.q4_k_m.gguf 1073741824";
    probeExit = 0;
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "id" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerInspectImage.mockResolvedValue({ status: 200, text: "", json: {} });
    docker.dockerPull.mockResolvedValue({ status: 200, text: "", json: null });
    docker.dockerStats.mockResolvedValue({ status: 200, text: "", json: { memory_stats: { usage: 3 * GIB, stats: { anon: 0.5 * GIB, inactive_file: 1 * GIB } } } });
    docker.dockerWait.mockImplementation(async (name: string) => {
      if (name === "rantai-peregrine-bench") {
        if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
        return { status: 200, text: "", json: { StatusCode: benchExit } };
      }
      if (name.startsWith("rantai-peregrine-stat-ui")) return { status: 200, text: "", json: { StatusCode: statExit } };
      if (name.startsWith("rantai-peregrine-probe")) return { status: 200, text: "", json: { StatusCode: probeExit } };
      return { status: 200, text: "", json: { StatusCode: 0 } };
    });
    docker.dockerLogs.mockImplementation(async (name: string) => {
      if (name === "rantai-peregrine-bench") return { status: 200, text: benchLog, json: null };
      if (name.startsWith("rantai-peregrine-stat-ui")) return { status: 200, text: `\u0001\u0000${statSizeLine}\n`, json: null };
      if (name.startsWith("rantai-peregrine-probe")) return { status: 200, text: probeLine, json: null };
      return { status: 200, text: "", json: null };
    });
    docker.dockerInspect.mockResolvedValue({
      status: 200,
      text: "",
      json: {
        Config: { Image: "ghcr.io/rantai-dev/peregrine:0.4.2", Cmd: ["-m", "/home/nonroot/models/qwen3-1.7b-Q4_K_M.gguf", "--alias", "qwen3-1.7b", "-t", "6"] },
        Mounts: [{ Type: "volume", Name: "rantai-llmops_peregrine_home", Destination: "/home/nonroot" }],
      },
    });
    capMock.getHostCapacity.mockResolvedValue(makeCapacity());
  });

  afterEach(() => {
    _resetInFlightForTest();
    _resetPeregrineBenchForTest();
  });

  const benchCreate = () => docker.dockerCreate.mock.calls.find(([name]) => name === "rantai-peregrine-bench");

  it("benchmarks the served model in a sealed throwaway container and reports the parsed result with the peak RAM", async () => {
    const initial = await startPeregrineBench({ source: "served" });
    expect(initial).toMatchObject({ phase: "running", target: { source: "served", label: "qwen3-1.7b", file: "qwen3-1.7b-Q4_K_M.gguf", quant: "Q4_K_M", threads: 6, fileBytes: 419430400 } });
    await settle("done");

    const cfg = benchCreate()![1] as {
      Image: string; Entrypoint: string[]; Cmd: string[]; User: string; NetworkDisabled: boolean;
      HostConfig: { Binds: string[]; NetworkMode: string; NanoCpus: number; Memory: number };
    };
    expect(cfg.Image).toBe("ghcr.io/rantai-dev/peregrine:0.4.2");
    expect(cfg.Entrypoint).toEqual(["/usr/local/bin/peregrine"]); // the image's own entrypoint is `peregrine serve`
    expect(cfg.Cmd).toEqual(["bench", "-m", "/home/nonroot/models/qwen3-1.7b-Q4_K_M.gguf", "--json", "--threads", "6", "--prompt-tokens", "512", "--tokens", "128"]);
    expect(cfg.User).toBe("65532:65532");
    expect(cfg.HostConfig.Binds).toEqual(["rantai-llmops_peregrine_home:/home/nonroot:ro"]);
    expect(cfg.HostConfig.NetworkMode).toBe("none");
    expect(cfg.NetworkDisabled).toBe(true);
    expect(cfg.HostConfig.NanoCpus).toBe(6_000_000_000);
    expect(cfg.HostConfig.Memory).toBeGreaterThan(2 * GIB);

    const s = getPeregrineBenchStatus();
    expect(s.error).toBeNull();
    expect(s.result).toMatchObject({
      prefillTokS: 300.5,
      decodeTokS: 22.25,
      ttftMsApprox: 1700,
      peakRamBytes: 2 * GIB, // usage 3 GiB minus inactive file cache 1 GiB (the legacy, cache dependent reading)
      peakAnonBytes: 0.5 * GIB,
      ramNeededBytes: 419430400 + 0.5 * GIB, // weights file + working memory
      fileBytes: 419430400,
      file: "qwen3-1.7b-Q4_K_M.gguf",
      quant: "Q4_K_M",
      simdTier: "neon-i8mm",
      threads: 4,
      promptTokens: 512,
      tokens: 128,
      image: "ghcr.io/rantai-dev/peregrine:0.4.2",
    });
    // the container is removed, and the mutex is free again
    expect(docker.dockerRemove).toHaveBeenLastCalledWith("rantai-peregrine-bench");
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("reports the same RAM estimate whether the model's page cache was charged to the container (cold) or not (warm)", async () => {
    const run = async (sample: unknown) => {
      _resetPeregrineBenchForTest();
      docker.dockerStats.mockResolvedValue({ status: 200, text: "", json: sample });
      await startPeregrineBench({ source: "served" });
      await settle("done");
      return getPeregrineBenchStatus().result!;
    };
    const cold = await run({ memory_stats: { usage: 1.29 * GIB, stats: { anon: 0.15 * GIB, file: 1.14 * GIB, active_file: 1.14 * GIB, inactive_file: 0 } } });
    const warm = await run({ memory_stats: { usage: 0.158 * GIB, stats: { anon: 0.15 * GIB, file: 0, active_file: 0, inactive_file: 0 } } });
    expect(cold.peakRamBytes).not.toBe(warm.peakRamBytes); // the raw reading is what was unreliable
    expect(cold.peakAnonBytes).toBe(warm.peakAnonBytes);
    expect(cold.ramNeededBytes).toBe(warm.ramNeededBytes);
    expect(warm.ramNeededBytes).toBe(419430400 + 0.15 * GIB);
  });

  it("has no estimate when the stats carry no anonymous figure, but keeps the raw reading", async () => {
    docker.dockerStats.mockResolvedValue({ status: 200, text: "", json: { memory_stats: { usage: 2 * GIB, stats: {} } } });
    await startPeregrineBench({ source: "served" });
    await settle("done");
    expect(getPeregrineBenchStatus().result).toMatchObject({ peakRamBytes: 2 * GIB, peakAnonBytes: null, ramNeededBytes: null });
  });

  it("keeps the highest of several memory samples", async () => {
    waitMs = 1150;
    const usages = [1, 3, 2, 1];
    let i = 0;
    docker.dockerStats.mockImplementation(async () => ({ status: 200, text: "", json: { memory_stats: { usage: usages[Math.min(i++, usages.length - 1)] * GIB, stats: { anon: usages[Math.min(i - 1, usages.length - 1)] * 0.1 * GIB } } } }));
    await startPeregrineBench({ source: "served", threads: 2 });
    await settle("done", 5000);
    expect(i).toBeGreaterThanOrEqual(3);
    expect(getPeregrineBenchStatus().result?.peakRamBytes).toBe(3 * GIB);
    expect(getPeregrineBenchStatus().result?.peakAnonBytes).toBeCloseTo(0.3 * GIB, -3);
  }, 10_000);

  it("fails with the log tail when the bench exits non-zero, still removes the container and frees the mutex", async () => {
    benchExit = 1;
    benchLog = "peregrine: cannot open session for /home/nonroot/models/x.gguf: unsupported architecture";
    await startPeregrineBench({ source: "served" });
    await settle("failed");
    expect(getPeregrineBenchStatus().error).toMatch(/exit 1.*unsupported architecture/);
    expect(getPeregrineBenchStatus().result).toBeNull();
    expect(docker.dockerRemove).toHaveBeenLastCalledWith("rantai-peregrine-bench");
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("explains an out-of-memory kill (137)", async () => {
    benchExit = 137;
    await startPeregrineBench({ source: "served" });
    await settle("failed");
    expect(getPeregrineBenchStatus().error).toMatch(/out of memory/);
  });

  it("fails when the output has no parsable result, and frees the mutex", async () => {
    benchLog = "peregrine: warming up\nnot json";
    await startPeregrineBench({ source: "served" });
    await settle("failed");
    expect(getPeregrineBenchStatus().error).toMatch(/no `peregrine bench --json` result/);
    expect(docker.dockerRemove).toHaveBeenLastCalledWith("rantai-peregrine-bench");
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("parses a result that has log lines around it", async () => {
    benchLog = `peregrine: using tuning profile x\r\n${BENCH_JSON.replace(/\n/g, "\r\n")}\r\nbye\r\n`;
    await startPeregrineBench({ source: "served" });
    await settle("done");
  });

  it("answers 409 while another engine operation runs, and creates nothing", async () => {
    acquireEngineOp("deploy:peregrine:x");
    await expect(startPeregrineBench({ source: "served" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("deploy:peregrine:x") });
    expect(docker.dockerCreate).not.toHaveBeenCalled();
  });

  it("answers 409 when the guardrail says RAM is short, before any container exists, and releases the mutex", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ availableGiB: 8.2 }));
    await expect(startPeregrineBench({ source: "served" })).rejects.toMatchObject({ status: 409, violations: [expect.objectContaining({ code: "memory_low" })] });
    expect(benchCreate()).toBeUndefined();
    expect(getPeregrineBenchStatus().phase).toBe("idle");
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("answers 400 for a bad request without touching Docker or the mutex", async () => {
    await expect(startPeregrineBench({ source: "hf", hfRepo: "nope", hfFile: "q.gguf" })).rejects.toMatchObject({ status: 400 });
    expect(docker.dockerCreate).not.toHaveBeenCalled();
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("answers 404 for a served benchmark when Peregrine does not exist, and 422 when it serves something unreadable", async () => {
    docker.dockerInspect.mockResolvedValue({ status: 404, text: "", json: { message: "No such container" } });
    await expect(startPeregrineBench({ source: "served" })).rejects.toMatchObject({ status: 404 });
    docker.dockerInspect.mockResolvedValue({ status: 200, text: "", json: { Config: { Image: "x", Cmd: ["-m", "hf:org/repo/file.gguf"] }, Mounts: [] } });
    await expect(startPeregrineBench({ source: "served" })).rejects.toMatchObject({ status: 422 });
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("downloads an HF file that is not on the volume yet (disk guardrail applies), skips the download when it is cached", async () => {
    statExit = 5; // not cached
    await startPeregrineBench({ source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf", fileSizeBytes: 0.4 * GIB });
    expect(getPeregrineBenchStatus().phase).toBe("downloading");
    await settle("done");
    const fetchHelper = docker.dockerCreate.mock.calls.find(([name]) => name === "rantai-peregrine-fetch-ui");
    expect((fetchHelper![1] as { Env: string[] }).Env).toContain("HF_FILE=qwen2.5-0.5b-instruct-q4_k_m.gguf");
    expect(getPeregrineBenchStatus().target).toMatchObject({ source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", quant: "Q4_K_M", label: "Qwen/Qwen2.5-0.5B-Instruct-GGUF" });

    docker.dockerCreate.mockClear();
    statExit = 0;
    await startPeregrineBench({ source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf" });
    expect(getPeregrineBenchStatus().phase).toBe("running");
    await settle("done");
    expect(docker.dockerCreate.mock.calls.some(([name]) => name === "rantai-peregrine-fetch-ui")).toBe(false);
  });

  it("refuses a download that leaves too little disk, but not a cached file", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ diskFreeGiB: 21 }));
    statExit = 5;
    await expect(startPeregrineBench({ source: "hf", hfRepo: "a/b", hfFile: "m-Q4_K_M.gguf", fileSizeBytes: 3 * GIB })).rejects.toMatchObject({ status: 409, violations: [expect.objectContaining({ code: "disk_low" })] });
    statExit = 0;
    await expect(startPeregrineBench({ source: "hf", hfRepo: "a/b", hfFile: "m-Q4_K_M.gguf", fileSizeBytes: 3 * GIB })).resolves.toMatchObject({ phase: "running" });
    await settle("done");
  });

  it("benchmarks the requested quant of a fine-tune export, copied under its own name so the served file is never replaced", async () => {
    await startPeregrineBench({ source: "finetune", fineTuneTag: "rantai-ask-ab12cd34", quant: "q4_k_m" });
    expect(getPeregrineBenchStatus().phase).toBe("copying");
    await settle("done");
    const probe = docker.dockerCreate.mock.calls.find(([name]) => String(name).startsWith("rantai-peregrine-probe"));
    expect((probe![1] as { Env: string[] }).Env).toEqual(["TAG=rantai-ask-ab12cd34", "QUANT=q4_k_m"]);
    const copy = docker.dockerCreate.mock.calls.find(([name]) => name === "rantai-peregrine-copy-ui");
    const env = (copy![1] as { Env: string[] }).Env;
    expect(env).toContain("SRC_FILE=rantai-ask-ab12cd34.q4_k_m.gguf");
    expect(env).toContain("LOCAL_FILE=rantai-ask-ab12cd34.q4_k_m.gguf");
    expect(env).not.toContain("LOCAL_FILE=rantai-ask-ab12cd34.gguf");
    expect(getPeregrineBenchStatus().target).toMatchObject({ source: "finetune", label: "rantai-ask-ab12cd34", quant: "Q4_K_M", fileBytes: 1073741824 });
  });

  it("answers 404 when the fine-tune has no export in that quant", async () => {
    probeExit = 3;
    await expect(startPeregrineBench({ source: "finetune", fineTuneTag: "rantai-ask-ab12cd34", quant: "f16" })).rejects.toMatchObject({ status: 404, message: expect.stringContaining("f16") });
    expect(() => acquireEngineOp("next")).not.toThrow();
  });

  it("answers 503 without a Docker socket", async () => {
    docker.dockerAvailable.mockReturnValue(false);
    await expect(startPeregrineBench({ source: "served" })).rejects.toMatchObject({ status: 503 });
  });
});

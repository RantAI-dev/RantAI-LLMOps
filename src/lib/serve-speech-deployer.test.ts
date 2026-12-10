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
  dockerUpdate: vi.fn(),
}));
const capMock = vi.hoisted(() => ({ getHostCapacity: vi.fn() }));

vi.mock("@/lib/docker-client", () => docker);
vi.mock("@/lib/engine-deployer", async (orig) => {
  const actual = await orig<typeof import("@/lib/engine-deployer")>();
  return { ...actual, getHostCapacity: capMock.getHostCapacity };
});

import { _resetInFlightForTest, acquireEngineOp } from "@/lib/engine-deployer";
import { estimateAsrMemoryBytes, GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  _resetAsrDeployForTest,
  ASR_ENTRYPOINT,
  evaluateAsrDeployGuardrails,
  getAsrDeployStatus,
  parseAsrDeployRequest,
  startAsrDeploy,
  stopAsr,
} from "@/lib/serve-speech-deployer";

const TL_PATH = "/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/42/models/whisper_asr_model";

function makeCapacity(o: { totalGiB?: number; availableGiB?: number; diskFreeGiB?: number } = {}): HostCapacity {
  const total = (o.totalGiB ?? 120) * GIB;
  const avail = (o.availableGiB ?? 30) * GIB;
  const diskFree = (o.diskFreeGiB ?? 130) * GIB;
  return {
    ts: "2026-12-09T00:00:00Z",
    memory: { totalBytes: total, availableBytes: avail, usedBytes: total - avail, reservedBufferBytes: 8 * GIB, allocatableBytes: Math.max(0, avail - 8 * GIB), enginesMemoryBytes: 0, otherHostMemoryBytes: 0 },
    cpu: { totalCores: 20, load1m: 0, load5m: 0, load15m: 0, allocatedEngineCores: 0, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: diskFree, minFreeBytes: 20 * GIB, ok: true },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [],
  };
}

const ok = (json: unknown = null) => ({ status: 200, text: "", json });

describe("ASR memory estimate", () => {
  it("ASR guardrail and capacity use the same estimate", () => {
    const cap = makeCapacity({ totalGiB: 128, availableGiB: 40 });
    const { estimatedRamBytes } = evaluateAsrDeployGuardrails(cap, { gpuUtil: 0.05, fromHub: false });
    expect(estimatedRamBytes).toBe(estimateAsrMemoryBytes(0.05, cap.memory.totalBytes));
    expect(estimatedRamBytes).toBe(Math.ceil(0.05 * 128 * GIB + GIB));
  });
});

describe("parseAsrDeployRequest", () => {
  it("rejects a path outside /root/.transformerlab", () => {
    expect(() => parseAsrDeployRequest({ model: "/etc/passwd" })).toThrow(/model must be/);
    expect(() => parseAsrDeployRequest({ model: "/root/.transformerlab/../../etc/x" })).toThrow(/model must be/);
    expect(() => parseAsrDeployRequest({ model: "/root/.transformerlab/orgs/a/workspace/experiments/rantai-ft/jobs/1/models/m/../../../x" })).toThrow(/model must be/);
    expect(() => parseAsrDeployRequest({ model: "not a repo" })).toThrow(/model must be/);
  });

  it("rejects a GPU share above 0.12 or below 0.02, and a bad name", () => {
    expect(() => parseAsrDeployRequest({ model: "openai/whisper-small", gpuUtil: 0.13 })).toThrow(/gpuUtil/);
    expect(() => parseAsrDeployRequest({ model: "openai/whisper-small", gpuUtil: 0.01 })).toThrow(/gpuUtil/);
    expect(() => parseAsrDeployRequest({ model: "openai/whisper-small", servedName: "a b" })).toThrow(/servedName/);
    expect(() => parseAsrDeployRequest({ model: "openai/whisper-small", maxNumSeqs: 99 })).toThrow(/maxNumSeqs/);
  });

  it("applies the defaults and tells a Hub id from a Transformer Lab path", () => {
    expect(parseAsrDeployRequest({ model: "openai/whisper-small" })).toEqual({
      model: "openai/whisper-small",
      servedName: "whisper",
      gpuUtil: 0.05,
      maxNumSeqs: 4,
      hfToken: null,
      fromHub: true,
    });
    expect(parseAsrDeployRequest({ model: TL_PATH, hfToken: " t " })).toMatchObject({ fromHub: false, hfToken: "t" });
  });
});

describe("evaluateAsrDeployGuardrails", () => {
  it("refuses when less than 8 GiB of host memory would remain", () => {
    // 0.12 x 120 GiB + 1 GiB = 15.4 GiB; 22 GiB available leaves 6.6 GiB < 8 GiB.
    const v = evaluateAsrDeployGuardrails(makeCapacity({ availableGiB: 22 }), { gpuUtil: 0.12, fromHub: false });
    expect(v.violations.map((x) => x.code)).toEqual(["memory_low"]);
    expect(evaluateAsrDeployGuardrails(makeCapacity({ availableGiB: 30 }), { gpuUtil: 0.05, fromHub: false }).violations).toEqual([]);
  });

  it("counts what the running speech engine gives back", () => {
    const cap = makeCapacity({ availableGiB: 22 });
    expect(evaluateAsrDeployGuardrails(cap, { gpuUtil: 0.12, fromHub: false }, 0).violations).toHaveLength(1);
    expect(evaluateAsrDeployGuardrails(cap, { gpuUtil: 0.12, fromHub: false }, 8 * GIB).violations).toEqual([]);
  });

  it("needs disk only for a model that is downloaded", () => {
    const cap = makeCapacity({ diskFreeGiB: 5 });
    expect(evaluateAsrDeployGuardrails(cap, { gpuUtil: 0.05, fromHub: true }).violations.map((x) => x.code)).toEqual(["disk_low"]);
    expect(evaluateAsrDeployGuardrails(cap, { gpuUtil: 0.05, fromHub: false }).violations).toEqual([]);
  });
});

describe("startAsrDeploy workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    _resetInFlightForTest();
    _resetAsrDeployForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerInspectImage.mockResolvedValue(ok({}));
    docker.dockerInspect.mockResolvedValue({ status: 404, text: "", json: null });
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerStop.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerRename.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "asr-id" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerUpdate.mockResolvedValue(ok());
    docker.dockerStats.mockResolvedValue(ok({}));
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "", json: null });
    capMock.getHostCapacity.mockResolvedValue(makeCapacity());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    _resetInFlightForTest();
    _resetAsrDeployForTest();
  });

  const settle = () => new Promise((r) => setTimeout(r, 60));

  it("creates rantai-asr with the env, binds, aliases and entrypoint", async () => {
    vi.stubEnv("ASR_VLLM_EXTRA_ARGS", "--task transcription");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [{ id: "whisper" }] })));
    const st = await startAsrDeploy({ model: "openai/whisper-small", hfToken: "hf_secret" });
    expect(st.phase).toBe("starting");
    expect(JSON.stringify(st)).not.toContain("hf_secret");
    await settle();
    const done = await getAsrDeployStatus();
    expect(done.phase).toBe("ready");
    expect(JSON.stringify(done)).not.toContain("hf_secret");
    const [name, cfg] = docker.dockerCreate.mock.calls[0] as [string, Record<string, unknown> & { Env: string[] }];
    expect(name).toBe("rantai-asr");
    expect(cfg.Env).toEqual(
      expect.arrayContaining([
        "ASR_MODEL=openai/whisper-small",
        "ASR_SERVED_NAME=whisper",
        "ASR_GPU_UTIL=0.05",
        "ASR_MAX_NUM_SEQS=4",
        "ASR_VLLM_EXTRA_ARGS=--task transcription",
        "VLLM_ENABLE_CUDA_COMPATIBILITY=0",
        "HF_TOKEN=hf_secret",
      ])
    );
    expect(cfg.Entrypoint).toEqual(["/bin/sh", "-c", ASR_ENTRYPOINT]);
    // The vLLM image has no soundfile/av, without which every transcription is a 400 (Fase 0).
    expect(ASR_ENTRYPOINT).toMatch(/pip install -q soundfile av/);
    expect(ASR_ENTRYPOINT.indexOf("pip install")).toBeLessThan(ASR_ENTRYPOINT.indexOf("exec vllm serve"));
    expect(cfg.HostConfig.Binds).toEqual([expect.stringMatching(/:\/root\/\.cache\/huggingface$/), expect.stringMatching(/:\/root\/\.transformerlab:ro$/)]);
    expect(cfg.HostConfig.RestartPolicy).toEqual({ Name: "no" });
    expect(cfg.HostConfig.DeviceRequests[0].Driver).toBe("nvidia");
    expect(cfg.NetworkingConfig.EndpointsConfig["rantai-llmops_llmops"].Aliases).toEqual(["asr", "rantai-asr"]);
    expect(docker.dockerUpdate).toHaveBeenCalledWith("rantai-asr", { RestartPolicy: { Name: "unless-stopped" } });
    expect(docker.dockerPull).not.toHaveBeenCalled();
  });

  /** A fetch that answers the health check and the warm-up (`warm` decides how the second one ends). */
  const stubEngine = (warm: () => Response | Promise<Response>) => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      return u.endsWith("/audio/transcriptions") ? warm() : Response.json({ data: [{ id: "whisper" }] });
    });
    vi.stubGlobal("fetch", f);
    return f;
  };
  const warmCalls = (f: ReturnType<typeof stubEngine>) => f.mock.calls.filter(([u]) => String(u).endsWith("/audio/transcriptions"));

  it("deploy sends one warm-up transcription before ready", async () => {
    const f = stubEngine(() => Response.json({ text: "" }));
    await startAsrDeploy({ model: "openai/whisper-small", servedName: "whisper-small-id" });
    expect((await getAsrDeployStatus()).phase).toBe("starting");
    await settle();
    expect((await getAsrDeployStatus()).phase).toBe("ready");
    const warm = warmCalls(f);
    expect(warm).toHaveLength(1);
    expect(String(warm[0]![0])).toBe("http://asr:8000/v1/audio/transcriptions");
    const init = warm[0]![1] as RequestInit;
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-small-id");
    expect(form.get("language")).toBe("en");
    const file = form.get("file") as File;
    expect(file.type).toBe("audio/wav");
    // one second of 16 kHz mono 16-bit silence: a 44-byte header and 32000 bytes of zeros
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(bytes.length).toBe(44 + 32_000);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(bytes.slice(44).every((b) => b === 0)).toBe(true);
    // the restart policy is only promoted after the warm-up
    expect(docker.dockerUpdate).toHaveBeenCalledWith("rantai-asr", { RestartPolicy: { Name: "unless-stopped" } });
  });

  it("warmupMs is in the status", async () => {
    stubEngine(async () => {
      await new Promise((r) => setTimeout(r, 25));
      return Response.json({ text: "" });
    });
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    const done = await getAsrDeployStatus();
    expect(done.phase).toBe("ready");
    expect(done.warmupMs).toBeGreaterThanOrEqual(20);
    expect(done.warmupMs).toBeLessThan(5_000);
    // a new deploy starts without the old number
    stubEngine(() => new Promise(() => {}));
    await startAsrDeploy({ model: "openai/whisper-tiny" });
    expect((await getAsrDeployStatus()).warmupMs).toBeUndefined();
  });

  it("uses ASR_WARMUP_URL when it is set", async () => {
    vi.stubEnv("ASR_WARMUP_URL", "http://asr-test:9000/v1/audio/transcriptions");
    const f = stubEngine(() => Response.json({ text: "" }));
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    expect(String(warmCalls(f)[0]![0])).toBe("http://asr-test:9000/v1/audio/transcriptions");
  });

  it("a warm-up 400 rolls back to rantai-asr-prev", async () => {
    docker.dockerInspect.mockImplementation(async () =>
      ok({ State: { Running: true, Status: "running" }, Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: ["ASR_MODEL=old/model"] }, NetworkSettings: { Networks: { "rantai-llmops_llmops": {} } } })
    );
    stubEngine(() => Response.json({ error: { message: "No module named soundfile" } }, { status: 400 }));
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    const done = await getAsrDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/first test transcription failed \(HTTP 400\).*soundfile/);
    expect(done.warmupMs).toBeUndefined();
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-asr", "rantai-asr-prev");
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-asr-prev", "rantai-asr");
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-asr");
    expect(docker.dockerUpdate).not.toHaveBeenCalledWith("rantai-asr", { RestartPolicy: { Name: "unless-stopped" } });
  });

  it("a warm-up timeout fails the deploy", async () => {
    vi.stubEnv("DEPLOYER_ASR_WARMUP_TIMEOUT_MS", "40");
    // The warm-up never answers; only the AbortSignal ends it.
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/audio/transcriptions")) {
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
      }
      return Response.json({ data: [] });
    });
    vi.stubGlobal("fetch", f);
    await startAsrDeploy({ model: "openai/whisper-small" });
    await new Promise((r) => setTimeout(r, 200));
    const done = await getAsrDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/did not finish within/);
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-asr");
  });

  it("ignores extra args that carry shell syntax", async () => {
    vi.stubEnv("ASR_VLLM_EXTRA_ARGS", "--x; rm -rf /");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    expect((docker.dockerCreate.mock.calls[0] as [string, { Env: string[] }])[1].Env).toContain("ASR_VLLM_EXTRA_ARGS=");
  });

  it("a failed health check rolls back to rantai-asr-prev", async () => {
    let started = false;
    docker.dockerStart.mockImplementation(async () => {
      started = true;
      return { status: 204, text: "", json: null };
    });
    docker.dockerInspect.mockImplementation(async () =>
      started
        ? ok({ State: { Status: "exited", ExitCode: 1 }, Config: { Env: [] } })
        : ok({ Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: ["ASR_MODEL=old/model"] }, NetworkSettings: { Networks: { "rantai-llmops_llmops": {} } } })
    );
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "ValueError: model type whisper is not supported", json: null });
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    const done = await getAsrDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/exited early.*whisper is not supported/);
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-asr", "rantai-asr-prev");
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-asr-prev", "rantai-asr");
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-asr");
  });

  it("the engine op is released after a failure", async () => {
    docker.dockerCreate.mockResolvedValue({ status: 500, text: "boom", json: { message: "no gpu" } });
    await startAsrDeploy({ model: "openai/whisper-small" });
    await settle();
    expect((await getAsrDeployStatus()).phase).toBe("failed");
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("a second deploy while one runs is 409", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    await startAsrDeploy({ model: "openai/whisper-small" });
    await expect(startAsrDeploy({ model: "openai/whisper-large-v3-turbo" })).rejects.toMatchObject({ status: 409 });
  });

  it("refuses with the violations when memory is short, without taking the mutex", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ availableGiB: 12 }));
    await expect(startAsrDeploy({ model: "openai/whisper-small", gpuUtil: 0.12 })).rejects.toMatchObject({
      status: 409,
      violations: [expect.objectContaining({ code: "memory_low" })],
    });
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("stop keeps the container", async () => {
    docker.dockerInspect.mockResolvedValue(ok({ State: { Running: true }, Config: { Env: ["ASR_MODEL=openai/whisper-small", "ASR_SERVED_NAME=whisper", "ASR_GPU_UTIL=0.05"] } }));
    const st = await stopAsr();
    expect(st.phase).toBe("stopped");
    expect(docker.dockerStop).toHaveBeenCalledWith("rantai-asr", 20);
    expect(docker.dockerRemove).not.toHaveBeenCalled();
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("describes a running container after a deployer restart", async () => {
    docker.dockerInspect.mockResolvedValue(ok({ State: { Running: true }, Config: { Env: ["ASR_MODEL=openai/whisper-small", "ASR_SERVED_NAME=whisper", "ASR_GPU_UTIL=0.05"] } }));
    expect(await getAsrDeployStatus()).toMatchObject({ phase: "ready", model: "openai/whisper-small", servedName: "whisper", gpuUtil: 0.05, container: { exists: true, running: true } });
  });
});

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
import { GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  _resetTtsDeployForTest,
  evaluateTtsDeployGuardrails,
  getTtsDeployStatus,
  parseTtsDeployRequest,
  startTtsDeploy,
  stopTts,
  TTS_ENTRYPOINT,
  ttsSpeechUrl,
} from "@/lib/serve-tts-deployer";
import { TTS_SERVER_PY } from "@/lib/tts-server-script";

const TL_PATH = "/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/42/models/tts_model";
const BASE = { model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" };

function makeCapacity(o: { totalGiB?: number; availableGiB?: number; diskFreeGiB?: number } = {}): HostCapacity {
  const total = (o.totalGiB ?? 120) * GIB;
  const avail = (o.availableGiB ?? 30) * GIB;
  const diskFree = (o.diskFreeGiB ?? 130) * GIB;
  return {
    ts: "2026-12-11T00:00:00Z",
    memory: { totalBytes: total, availableBytes: avail, usedBytes: total - avail, reservedBufferBytes: 8 * GIB, allocatableBytes: Math.max(0, avail - 8 * GIB), enginesMemoryBytes: 0, otherHostMemoryBytes: 0 },
    cpu: { totalCores: 20, load1m: 0, load5m: 0, load15m: 0, allocatedEngineCores: 0, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: diskFree, minFreeBytes: 20 * GIB, ok: true },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [],
  };
}

const ok = (json: unknown = null) => ({ status: 200, text: "", json });

describe("parseTtsDeployRequest", () => {
  it("parse rejects four models", () => {
    const four = [1, 2, 3, 4].map((i) => ({ model: "facebook/mms-tts-ind", servedName: `m${i}` }));
    expect(() => parseTtsDeployRequest({ models: four })).toThrow(/at most 3/);
    expect(() => parseTtsDeployRequest({ models: [] })).toThrow(/at least one/);
    expect(() => parseTtsDeployRequest({})).toThrow(/models/);
  });

  it("parse rejects duplicate served names", () => {
    expect(() => parseTtsDeployRequest({ models: [BASE, { model: TL_PATH, servedName: "mms-tts-ind" }] })).toThrow(/used twice/);
  });

  it("parse rejects a path outside /root/.transformerlab", () => {
    for (const model of ["/etc/passwd", "/root/.transformerlab/../../etc/x", "/root/.transformerlab/orgs/a/workspace/experiments/e/jobs/1/models/m/../../../x", "not a repo"]) {
      expect(() => parseTtsDeployRequest({ models: [{ model, servedName: "x" }] })).toThrow(/model must be/);
    }
  });

  it("rejects a bad name, device and thread count", () => {
    expect(() => parseTtsDeployRequest({ models: [{ ...BASE, servedName: "a b" }] })).toThrow(/servedName/);
    expect(() => parseTtsDeployRequest({ models: [{ ...BASE, servedName: "" }] })).toThrow(/servedName/);
    expect(() => parseTtsDeployRequest({ models: [BASE], device: "tpu" })).toThrow(/device/);
    expect(() => parseTtsDeployRequest({ models: [BASE], threads: 9 })).toThrow(/threads/);
    expect(() => parseTtsDeployRequest({ models: [BASE], threads: 0 })).toThrow(/threads/);
  });

  it("applies the defaults and tells a Hub model from a Transformer Lab path", () => {
    expect(parseTtsDeployRequest({ models: [BASE] })).toEqual({ models: [BASE], device: "cpu", threads: 4, hfToken: null, fromHub: true });
    expect(parseTtsDeployRequest({ models: [{ model: TL_PATH, servedName: "ft" }], hfToken: " t ", device: "cuda", threads: 2 })).toMatchObject({ fromHub: false, hfToken: "t", device: "cuda", threads: 2 });
  });
});

describe("evaluateTtsDeployGuardrails", () => {
  it("guardrail refuses when less than 8 GiB would remain", () => {
    // the container is capped at 4 GiB; 11 GiB available leaves 7 GiB < 8 GiB
    const v = evaluateTtsDeployGuardrails(makeCapacity({ availableGiB: 11 }), { fromHub: false });
    expect(v.violations.map((x) => x.code)).toEqual(["memory_low"]);
    expect(v.estimatedRamBytes).toBe(4 * GIB);
    expect(evaluateTtsDeployGuardrails(makeCapacity({ availableGiB: 13 }), { fromHub: false }).violations).toEqual([]);
    // what the running engine gives back counts
    expect(evaluateTtsDeployGuardrails(makeCapacity({ availableGiB: 11 }), { fromHub: false }, 2 * GIB).violations).toEqual([]);
  });

  it("needs disk only for a model that is downloaded", () => {
    const cap = makeCapacity({ diskFreeGiB: 1 });
    expect(evaluateTtsDeployGuardrails(cap, { fromHub: true }).violations.map((x) => x.code)).toEqual(["disk_low"]);
    expect(evaluateTtsDeployGuardrails(cap, { fromHub: false }).violations).toEqual([]);
  });

  it("uses TTS_MEMORY_LIMIT_BYTES when it is set", () => {
    vi.stubEnv("TTS_MEMORY_LIMIT_BYTES", String(6 * GIB));
    expect(evaluateTtsDeployGuardrails(makeCapacity({ availableGiB: 13 }), { fromHub: false }).violations).toHaveLength(1);
    vi.unstubAllEnvs();
  });
});

describe("startTtsDeploy workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    _resetInFlightForTest();
    _resetTtsDeployForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerInspectImage.mockResolvedValue(ok({}));
    docker.dockerInspect.mockResolvedValue({ status: 404, text: "", json: null });
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerStop.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerRename.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "tts-id" } });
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
    _resetTtsDeployForTest();
  });

  const settle = () => new Promise((r) => setTimeout(r, 60));

  /** A fetch that answers /health and the warm-up (`warm` decides how each synthesis ends). */
  const stubEngine = (warm: (body: { model: string }) => Response | Promise<Response> = () => new Response(new Uint8Array(44), { headers: { "Content-Type": "audio/wav" } })) => {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      return u.endsWith("/v1/audio/speech") ? warm(JSON.parse(String(init?.body))) : Response.json({ status: "ok" });
    });
    vi.stubGlobal("fetch", f);
    return f;
  };
  const warmCalls = (f: ReturnType<typeof stubEngine>) => f.mock.calls.filter(([u]) => String(u).endsWith("/v1/audio/speech"));

  it("deploy creates rantai-tts on CPU with no device request, memory and cpu limits", async () => {
    const f = stubEngine();
    const st = await startTtsDeploy({ models: [BASE], hfToken: "hf_secret" });
    expect(st.phase).toBe("starting");
    expect(JSON.stringify(st)).not.toContain("hf_secret");
    await settle();
    const done = await getTtsDeployStatus();
    expect(done.phase).toBe("ready");
    expect(JSON.stringify(done)).not.toContain("hf_secret");
    expect(done.warmupMs).toBeGreaterThanOrEqual(0);
    const [name, cfg] = docker.dockerCreate.mock.calls[0] as [string, Record<string, unknown> & { Env: string[]; HostConfig: Record<string, unknown> & { Binds: string[] }; NetworkingConfig: { EndpointsConfig: Record<string, { Aliases: string[] }> } }];
    expect(name).toBe("rantai-tts");
    expect(cfg.HostConfig.DeviceRequests).toBeUndefined();
    expect(cfg.HostConfig.Memory).toBe(4 * GIB);
    expect(cfg.HostConfig.MemorySwap).toBe(4 * GIB);
    expect(cfg.HostConfig.NanoCpus).toBe(4_000_000_000);
    expect(cfg.HostConfig.RestartPolicy).toEqual({ Name: "no" });
    expect(cfg.HostConfig.Binds).toEqual([expect.stringMatching(/:\/root\/\.cache\/huggingface$/), expect.stringMatching(/:\/root\/\.transformerlab:ro$/)]);
    expect(cfg.Entrypoint).toEqual(["/bin/sh", "-c", TTS_ENTRYPOINT]);
    expect(cfg.Env).toEqual(
      expect.arrayContaining([
        `TTS_SERVER_PY=${TTS_SERVER_PY}`,
        `TTS_MODELS=${JSON.stringify([{ name: "mms-tts-ind", path: "facebook/mms-tts-ind" }])}`,
        "TTS_DEVICE=cpu",
        "TTS_THREADS=4",
        "TTS_PORT=8300",
        "HF_TOKEN=hf_secret",
      ])
    );
    expect(cfg.Env.some((e) => e.startsWith("VLLM_ENABLE_CUDA_COMPATIBILITY"))).toBe(false);
    expect(cfg.NetworkingConfig.EndpointsConfig["rantai-llmops_llmops"]!.Aliases).toEqual(["tts", "rantai-tts"]);
    expect(TTS_ENTRYPOINT).toContain('exec python3 -c "$TTS_SERVER_PY"');
    // The restart policy is only promoted after health and warm-up.
    expect(docker.dockerUpdate).toHaveBeenCalledWith("rantai-tts", { RestartPolicy: { Name: "unless-stopped" } });
    expect(String(f.mock.calls[0]![0])).toBe("http://tts:8300/health");
    expect(docker.dockerPull).not.toHaveBeenCalled();
  });

  it("deploy sends one warm-up sentence per model before ready", async () => {
    const f = stubEngine();
    await startTtsDeploy({ models: [BASE, { model: TL_PATH, servedName: "mms-tts-ind-ft" }] });
    expect((await getTtsDeployStatus()).phase).toBe("starting");
    await settle();
    expect((await getTtsDeployStatus()).phase).toBe("ready");
    const warm = warmCalls(f);
    expect(warm.map(([, init]) => JSON.parse(String((init as RequestInit).body)))).toEqual([
      { model: "mms-tts-ind", input: "Halo.", response_format: "wav" },
      { model: "mms-tts-ind-ft", input: "Halo.", response_format: "wav" },
    ]);
    expect(String(warm[0]![0])).toBe("http://tts:8300/v1/audio/speech");
    const cfg = (docker.dockerCreate.mock.calls[0] as [string, { Env: string[] }])[1];
    expect(cfg.Env).toContain(`TTS_MODELS=${JSON.stringify([{ name: "mms-tts-ind", path: "facebook/mms-tts-ind" }, { name: "mms-tts-ind-ft", path: TL_PATH }])}`);
    expect((await getTtsDeployStatus()).models).toEqual([BASE, { model: TL_PATH, servedName: "mms-tts-ind-ft" }]);
  });

  it("uses TTS_WARMUP_URL and TTS_HEALTH_URL when they are set", async () => {
    vi.stubEnv("TTS_HEALTH_URL", "http://tts-test:9000/health");
    expect(ttsSpeechUrl()).toBe("http://tts-test:9000/v1/audio/speech");
    vi.stubEnv("TTS_WARMUP_URL", "http://other:1/v1/audio/speech");
    expect(ttsSpeechUrl()).toBe("http://other:1/v1/audio/speech");
    const f = stubEngine();
    await startTtsDeploy({ models: [BASE] });
    await settle();
    expect(String(warmCalls(f)[0]![0])).toBe("http://other:1/v1/audio/speech");
    expect(String(f.mock.calls[0]![0])).toBe("http://tts-test:9000/health");
  });

  it("cuda adds the nvidia device request", async () => {
    stubEngine();
    await startTtsDeploy({ models: [BASE], device: "cuda", threads: 2 });
    await settle();
    const cfg = (docker.dockerCreate.mock.calls[0] as [string, { Env: string[]; HostConfig: { DeviceRequests: { Driver: string }[]; NanoCpus: number } }])[1];
    expect(cfg.HostConfig.DeviceRequests[0]!.Driver).toBe("nvidia");
    expect(cfg.HostConfig.NanoCpus).toBe(2_000_000_000);
    expect(cfg.Env).toEqual(expect.arrayContaining(["TTS_DEVICE=cuda", "VLLM_ENABLE_CUDA_COMPATIBILITY=0"]));
  });

  it("a failed warm-up rolls back to rantai-tts-prev", async () => {
    docker.dockerInspect.mockImplementation(async () =>
      ok({ State: { Running: true, Status: "running" }, Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: ["TTS_DEVICE=cpu"] }, NetworkSettings: { Networks: { "rantai-llmops_llmops": {} } } })
    );
    stubEngine(() => Response.json({ error: { message: "synthesis_failed" } }, { status: 500 }));
    await startTtsDeploy({ models: [BASE] });
    await settle();
    const done = await getTtsDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/test sentence for "mms-tts-ind" failed \(HTTP 500\)/);
    expect(done.warmupMs).toBeUndefined();
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-tts", "rantai-tts-prev");
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-tts-prev", "rantai-tts");
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-tts");
    expect(docker.dockerUpdate).not.toHaveBeenCalledWith("rantai-tts", { RestartPolicy: { Name: "unless-stopped" } });
  });

  it("a warm-up timeout fails the deploy", async () => {
    vi.stubEnv("DEPLOYER_TTS_WARMUP_TIMEOUT_MS", "40");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/v1/audio/speech")) return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
        return Response.json({ status: "ok" });
      })
    );
    await startTtsDeploy({ models: [BASE] });
    await new Promise((r) => setTimeout(r, 200));
    const done = await getTtsDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/did not finish within/);
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-tts");
  });

  it("a container that exits while loading rolls back and reports the log line", async () => {
    let started = false;
    docker.dockerStart.mockImplementation(async () => {
      started = true;
      return { status: 204, text: "", json: null };
    });
    docker.dockerInspect.mockImplementation(async () =>
      started
        ? ok({ State: { Status: "exited", ExitCode: 1 }, Config: { Env: [] } })
        : ok({ Config: { Image: "vllm/vllm-openai:cu130-nightly", Env: ["TTS_DEVICE=cpu"] }, NetworkSettings: { Networks: { "rantai-llmops_llmops": {} } } })
    );
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "OSError: facebook/mms-tts-xxx is not a local folder", json: null });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await startTtsDeploy({ models: [BASE] });
    await settle();
    const done = await getTtsDeployStatus();
    expect(done.phase).toBe("failed");
    expect(done.error).toMatch(/exited early.*not a local folder/);
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-tts-prev", "rantai-tts");
  });

  it("the engine op is released after a failure", async () => {
    docker.dockerCreate.mockResolvedValue({ status: 500, text: "boom", json: { message: "no memory" } });
    await startTtsDeploy({ models: [BASE] });
    await settle();
    expect((await getTtsDeployStatus()).phase).toBe("failed");
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("a second deploy while one runs is 409", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    await startTtsDeploy({ models: [BASE] });
    await expect(startTtsDeploy({ models: [BASE] })).rejects.toMatchObject({ status: 409 });
  });

  it("refuses with the violations when memory is short, without taking the mutex", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ availableGiB: 10 }));
    await expect(startTtsDeploy({ models: [BASE] })).rejects.toMatchObject({ status: 409, violations: [expect.objectContaining({ code: "memory_low" })] });
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("stop keeps the container", async () => {
    docker.dockerInspect.mockResolvedValue(ok({ State: { Running: true }, Config: { Env: [] } }));
    const st = await stopTts();
    expect(st.phase).toBe("stopped");
    expect(docker.dockerStop).toHaveBeenCalledWith("rantai-tts", 20);
    expect(docker.dockerUpdate).toHaveBeenCalledWith("rantai-tts", { RestartPolicy: { Name: "no" } });
    expect(docker.dockerRemove).not.toHaveBeenCalled();
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("stop is a 404 when there is no container", async () => {
    await expect(stopTts()).rejects.toMatchObject({ status: 404 });
    expect(() => acquireEngineOp("probe")).not.toThrow();
  });

  it("describes a running container after a deployer restart", async () => {
    const models = JSON.stringify([{ name: "mms-tts-ind", path: "facebook/mms-tts-ind" }]);
    docker.dockerInspect.mockResolvedValue(ok({ State: { Running: true }, Config: { Env: [`TTS_MODELS=${models}`, "TTS_DEVICE=cpu"] } }));
    expect(await getTtsDeployStatus()).toMatchObject({ phase: "ready", models: [BASE], device: "cpu", container: { exists: true, running: true } });
  });
});

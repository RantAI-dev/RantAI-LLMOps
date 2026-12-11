// @vitest-environment node
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const lib = vi.hoisted(() => ({
  duoPairStatus: vi.fn(),
  startDuoDeploy: vi.fn(),
  rollbackDuoRole: vi.fn(),
}));
const eng = vi.hoisted(() => ({
  getHostCapacity: vi.fn(),
  controlEngine: vi.fn(),
}));
const pg = vi.hoisted(() => ({
  getPeregrineDeployStatus: vi.fn(),
  startPeregrineDeploy: vi.fn(),
}));
const gpu = vi.hoisted(() => ({
  getGpuDeployStatus: vi.fn(),
  startGpuEngineDeploy: vi.fn(),
}));
const asr = vi.hoisted(() => ({
  getAsrDeployStatus: vi.fn(),
  startAsrDeploy: vi.fn(),
  stopAsr: vi.fn(),
}));
const tts = vi.hoisted(() => ({
  getTtsDeployStatus: vi.fn(),
  startTtsDeploy: vi.fn(),
  stopTts: vi.fn(),
}));
const trained = vi.hoisted(() => ({ scanTrainedModels: vi.fn() }));
vi.mock("@/lib/serve-trained-models", async (orig) => ({ ...(await orig<typeof import("@/lib/serve-trained-models")>()), ...trained }));
vi.mock("@/lib/serve-speech-deployer", async (orig) => ({ ...(await orig<typeof import("@/lib/serve-speech-deployer")>()), ...asr }));
vi.mock("@/lib/serve-tts-deployer", async (orig) => ({ ...(await orig<typeof import("@/lib/serve-tts-deployer")>()), ...tts }));
vi.mock("@/lib/duo-deploy", async (orig) => ({ ...(await orig<typeof import("@/lib/duo-deploy")>()), ...lib }));
vi.mock("@/lib/engine-deployer", async (orig) => ({ ...(await orig<typeof import("@/lib/engine-deployer")>()), ...eng }));
vi.mock("@/lib/serve-peregrine-deployer", async (orig) => ({ ...(await orig<typeof import("@/lib/serve-peregrine-deployer")>()), ...pg }));
vi.mock("@/lib/serve-gpu-deployer", async (orig) => ({ ...(await orig<typeof import("@/lib/serve-gpu-deployer")>()), ...gpu }));

import { createDeployerServer, tokenMatches } from "@/deployer/server";
import { DuoDeployError } from "@/lib/duo-deploy";
import { DeployerError } from "@/lib/engine-deployer";

const TOKEN = "t".repeat(32);
const server = createDeployerServer(TOKEN);
let base = "";
const call = (path: string, init: RequestInit & { auth?: boolean } = {}) =>
  fetch(base + path, { ...init, headers: init.auth === false ? {} : { Authorization: `Bearer ${TOKEN}` } }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));
beforeEach(() => {
  vi.clearAllMocks();
});

describe("tokenMatches", () => {
  it("needs the exact bearer token", () => {
    expect(tokenMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(tokenMatches(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenMatches(TOKEN, TOKEN)).toBe(false);
    expect(tokenMatches(undefined, TOKEN)).toBe(false);
    expect(tokenMatches("Bearer ", "")).toBe(false);
  });
});

describe("duo-deployer", () => {
  it("answers /healthz without a token and nothing else", async () => {
    expect(await call("/healthz", { auth: false })).toEqual({ status: 200, json: { ok: true } });
    expect((await call("/status", { auth: false })).status).toBe(401);
    expect(lib.duoPairStatus).not.toHaveBeenCalled();
  });

  it("serves the pair status", async () => {
    lib.duoPairStatus.mockResolvedValue({ docker: true, roles: {} });
    expect(await call("/status")).toEqual({ status: 200, json: { docker: true, roles: {} } });
  });

  it("validates a deployment before starting it", async () => {
    const bad = await call("/deploy", { method: "POST", body: JSON.stringify({ role: "s1", baseModel: "not a model" }) });
    expect(bad.status).toBe(400);
    expect(lib.startDuoDeploy).not.toHaveBeenCalled();

    lib.startDuoDeploy.mockReturnValue({ role: "s1", phase: "replacing" });
    const good = await call("/deploy", { method: "POST", body: JSON.stringify({ role: "s1", baseModel: "Qwen/Qwen3-1.7B" }) });
    expect(good).toEqual({ status: 202, json: { role: "s1", phase: "replacing" } });
    expect(lib.startDuoDeploy).toHaveBeenCalledWith({ role: "s1", baseModel: "Qwen/Qwen3-1.7B", adapterPath: null, maxModelLen: 8192 });
  });

  it("passes the library's status codes through", async () => {
    lib.startDuoDeploy.mockImplementation(() => {
      throw new DuoDeployError("System 1 is already being replaced", 409);
    });
    expect(await call("/deploy", { method: "POST", body: JSON.stringify({ role: "s1", baseModel: "Qwen/Qwen3-1.7B" }) })).toEqual({
      status: 409,
      json: { error: "System 1 is already being replaced" },
    });
  });

  it("rolls back one role only", async () => {
    expect((await call("/rollback", { method: "POST", body: JSON.stringify({ role: "s3" }) })).status).toBe(400);
    expect(await call("/rollback", { method: "POST", body: JSON.stringify({ role: "s2" }) })).toEqual({ status: 200, json: { ok: true } });
    expect(lib.rollbackDuoRole).toHaveBeenCalledWith("s2");
  });

  it("rejects bad JSON, large bodies and unknown paths", async () => {
    expect((await call("/deploy", { method: "POST", body: "{" })).status).toBe(400);
    const big = await fetch(base + "/deploy", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: "x".repeat(20_000) }).catch(
      () => null,
    );
    expect(big === null || big.status === 413).toBe(true);
    expect((await call("/containers/create", { method: "POST", body: "{}" })).status).toBe(404);
    expect((await call("/deploy")).status).toBe(404);
  });

  it("serves /capacity and enforces auth", async () => {
    expect((await call("/capacity", { auth: false })).status).toBe(401);
    eng.getHostCapacity.mockResolvedValue({ ts: "2026-12-03T00:00:00Z", engines: [] });
    expect(await call("/capacity")).toEqual({ status: 200, json: { ts: "2026-12-03T00:00:00Z", engines: [] } });
  });

  it("validates and handles /engines/start and /engines/stop with guardrail errors", async () => {
    expect((await call("/engines/start", { method: "POST", body: JSON.stringify({ engine: "not-an-engine" }) })).status).toBe(400);
    expect(eng.controlEngine).not.toHaveBeenCalled();

    eng.controlEngine.mockResolvedValueOnce({ ok: true, engine: "peregrine", action: "stop" });
    expect(await call("/engines/stop", { method: "POST", body: JSON.stringify({ engine: "peregrine" }) })).toEqual({
      status: 200,
      json: { ok: true, engine: "peregrine", action: "stop" },
    });
    expect(eng.controlEngine).toHaveBeenCalledWith("peregrine", "stop");

    eng.controlEngine.mockRejectedValueOnce(
      new DeployerError("Insufficient host memory", 409, [{ code: "memory_low", message: "low" }])
    );
    expect(await call("/engines/start", { method: "POST", body: JSON.stringify({ engine: "vllm" }) })).toEqual({
      status: 409,
      json: { error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] },
    });
  });

  it("serves Peregrine deploy status and accepts async deploy (202)", async () => {
    pg.getPeregrineDeployStatus.mockResolvedValueOnce({ phase: "idle", current: { alias: "qwen3-1.7b" } });
    expect(await call("/engines/peregrine/status")).toEqual({
      status: 200,
      json: { phase: "idle", current: { alias: "qwen3-1.7b" } },
    });

    pg.startPeregrineDeploy.mockResolvedValueOnce({ phase: "fetching", target: { alias: "qwen2.5-0.5b" } });
    expect(
      await call("/engines/peregrine/deploy", {
        method: "POST",
        body: JSON.stringify({ hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf" }),
      })
    ).toEqual({
      status: 202,
      json: { phase: "fetching", target: { alias: "qwen2.5-0.5b" } },
    });
  });

  it("serves vLLM and SGLang deploy status and accepts async deploy (202)", async () => {
    gpu.getGpuDeployStatus.mockResolvedValueOnce({ engine: "vllm", phase: "idle" });
    expect(await call("/engines/vllm/status")).toEqual({ status: 200, json: { engine: "vllm", phase: "idle" } });

    gpu.startGpuEngineDeploy.mockResolvedValueOnce({ engine: "sglang", phase: "recreating" });
    expect(
      await call("/engines/sglang/deploy", {
        method: "POST",
        body: JSON.stringify({ baseModel: "Qwen/Qwen2.5-0.5B-Instruct" }),
      })
    ).toEqual({ status: 202, json: { engine: "sglang", phase: "recreating" } });
    expect(gpu.startGpuEngineDeploy).toHaveBeenCalledWith("sglang", { baseModel: "Qwen/Qwen2.5-0.5B-Instruct" });
  });
});

describe("text to speech engine", () => {
  it("routes status, deploy (202) and stop, and needs the token", async () => {
    tts.getTtsDeployStatus.mockResolvedValue({ phase: "idle" });
    tts.startTtsDeploy.mockResolvedValue({ phase: "starting" });
    tts.stopTts.mockResolvedValue({ phase: "stopped" });
    expect((await call("/engines/tts/status")).json).toEqual({ phase: "idle" });
    const body = { models: [{ model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" }] };
    const dep = await call("/engines/tts/deploy", { method: "POST", body: JSON.stringify(body) });
    expect(dep.status).toBe(202);
    expect(tts.startTtsDeploy).toHaveBeenCalledWith(body);
    expect((await call("/engines/tts/stop", { method: "POST" })).json).toEqual({ phase: "stopped" });
    expect((await call("/engines/tts/status", { auth: false })).status).toBe(401);
    expect((await call("/engines/tts/deploy", { method: "POST", body: "{}", auth: false })).status).toBe(401);
  });

  it("passes the guardrail violations of a refused deploy", async () => {
    tts.startTtsDeploy.mockRejectedValue(new DeployerError("low", 409, [{ code: "memory_low", message: "low" }]));
    const r = await call("/engines/tts/deploy", { method: "POST", body: "{}" });
    expect(r.status).toBe(409);
    expect(r.json.violations).toHaveLength(1);
  });
});

describe("speech recognition engine", () => {
  it("routes status, deploy (202) and stop, and needs the token", async () => {
    asr.getAsrDeployStatus.mockResolvedValue({ phase: "idle" });
    asr.startAsrDeploy.mockResolvedValue({ phase: "starting" });
    asr.stopAsr.mockResolvedValue({ phase: "stopped" });
    expect((await call("/engines/asr/status")).json).toEqual({ phase: "idle" });
    const dep = await call("/engines/asr/deploy", { method: "POST", body: JSON.stringify({ model: "openai/whisper-small" }) });
    expect(dep.status).toBe(202);
    expect(asr.startAsrDeploy).toHaveBeenCalledWith({ model: "openai/whisper-small" });
    expect((await call("/engines/asr/stop", { method: "POST" })).json).toEqual({ phase: "stopped" });
    expect((await call("/engines/asr/status", { auth: false })).status).toBe(401);
  });

  it("passes the guardrail violations of a refused deploy", async () => {
    asr.startAsrDeploy.mockRejectedValue(new DeployerError("low", 409, [{ code: "memory_low", message: "low" }]));
    const r = await call("/engines/asr/deploy", { method: "POST", body: "{}" });
    expect(r.status).toBe(409);
    expect(r.json.violations).toHaveLength(1);
  });
});

describe("trained model scan", () => {
  it("routes the speech and adapter scans", async () => {
    trained.scanTrainedModels.mockImplementation(async (kind: string) => ({ kind, scannedAt: "t", models: [], truncated: false, skipped: 0 }));
    expect((await call("/models/trained/speech")).json).toMatchObject({ kind: "speech", models: [] });
    expect((await call("/models/trained/adapters")).json).toMatchObject({ kind: "adapters" });
    expect(trained.scanTrainedModels.mock.calls.map((c) => c[0])).toEqual(["speech", "adapters"]);
  });

  it("routes are behind the bearer token", async () => {
    expect((await call("/models/trained/speech", { auth: false })).status).toBe(401);
    expect((await call("/models/trained/adapters", { auth: false })).status).toBe(401);
    expect(trained.scanTrainedModels).not.toHaveBeenCalled();
  });

  it("an unknown /models/trained/<x> path is 404 and never scans", async () => {
    expect((await call("/models/trained/llm")).status).toBe(404);
    expect((await call("/models/trained/speech/extra")).status).toBe(404);
    expect((await call("/models/trained")).status).toBe(404);
    expect((await call("/models/trained/speech", { method: "POST", body: "{}" })).status).toBe(404);
    expect(trained.scanTrainedModels).not.toHaveBeenCalled();
  });

  it("a failed scan is a 502 with its reason", async () => {
    trained.scanTrainedModels.mockRejectedValue(new DeployerError("Could not scan the Transformer Lab volume: x", 502));
    const r = await call("/models/trained/speech");
    expect(r.status).toBe(502);
    expect(r.json.error).toMatch(/Could not scan/);
  });
});

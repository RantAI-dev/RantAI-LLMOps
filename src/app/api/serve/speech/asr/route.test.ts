// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  denied: null as Response | null,
  job: null as null | { id: string; kind?: string; status: string },
  models: [] as { jobId: string; path: string; kind: "asr" | "tts"; base: string }[],
}));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "hf_test_secret") }));
vi.mock("@/lib/finetune", () => ({ fetchTrainingJob: vi.fn(async () => m.job) }));
vi.mock("@/lib/trained-speech-models", () => ({ locateTrainedSpeechModels: vi.fn(async () => ({ models: m.models, ...(m.error ? { error: m.error } : {}) })) }));

import { GET, POST } from "@/app/api/serve/speech/asr/route";
import { POST as STOP } from "@/app/api/serve/speech/asr/stop/route";

const req = (body?: unknown) =>
  new Request("http://x/api/serve/speech/asr", body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never;

const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/42/models/whisper_asr_model";

describe("/api/serve/speech/asr", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    m.denied = null;
    m.job = null;
    m.models = [];
    m.error = undefined;
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("401 when signed out", async () => {
    m.denied = new Response("no", { status: 401 });
    expect((await GET(req())).status).toBe(401);
    expect((await POST(req({ source: "hf", model: "openai/whisper-small" }))).status).toBe(401);
    expect((await STOP(req({}))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("503 when the deployer is not configured, and GET says so", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    expect(await (await GET(req())).json()).toEqual({ configured: false, status: null });
    expect((await POST(req({ source: "hf", model: "openai/whisper-small" }))).status).toBe(503);
    expect((await STOP(req({}))).status).toBe(503);
  });

  it("injects the Hugging Face token server-side and never returns it", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    const res = await POST(req({ source: "hf", model: "openai/whisper-small", servedName: "whisper", gpuUtil: 0.05 }));
    expect(res.status).toBe(202);
    expect(JSON.stringify(await res.json())).not.toContain("hf_test_secret");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ model: "openai/whisper-small", servedName: "whisper", gpuUtil: 0.05, hfToken: "hf_test_secret" });
  });

  it("serves a finished ASR fine-tune by the path found on disk, without a token", async () => {
    m.job = { id: "42", kind: "asr", status: "COMPLETE" };
    m.models = [{ jobId: "42", path: PATH, kind: "asr", base: "openai/whisper-small" }];
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42" }))).status).toBe(202);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.model).toBe(PATH);
    expect(sent).not.toHaveProperty("hfToken");
  });

  it("asr deploy finds the job through the deployer list", async () => {
    m.job = { id: "42", kind: "asr", status: "COMPLETE" };
    m.models = [
      { jobId: "7", path: PATH.replace("42", "7"), kind: "asr", base: "openai/whisper-small" },
      { jobId: "42", path: PATH, kind: "asr", base: "openai/whisper-small" },
    ];
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42", servedName: "whisper-small-id" }))).status).toBe(202);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ model: PATH, servedName: "whisper-small-id" });
  });

  it("asr deploy from a fine-tune returns 502 with the locator error", async () => {
    m.job = { id: "42", kind: "asr", status: "COMPLETE" };
    m.error = "Could not scan the Transformer Lab volume: docker socket timeout";
    const res = await POST(req({ source: "finetune", fineTuneJobId: "42" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Could not scan the Transformer Lab volume/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a fine-tune job without an ASR model is 400; a missing, unfinished or non-ASR job is refused", async () => {
    m.job = { id: "42", kind: "asr", status: "COMPLETE" };
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42" }))).status).toBe(400);
    m.job = { id: "42", kind: "vision", status: "COMPLETE" };
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42" }))).status).toBe(400);
    m.job = { id: "42", kind: "asr", status: "RUNNING" };
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42" }))).status).toBe(409);
    m.job = null;
    expect((await POST(req({ source: "finetune", fineTuneJobId: "42" }))).status).toBe(404);
    expect((await POST(req({ source: "finetune", fineTuneJobId: "../x" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a missing model, an unknown source and bad JSON", async () => {
    expect((await POST(req({ source: "hf" }))).status).toBe(400);
    expect((await POST(req({ source: "url", model: "a/b" }))).status).toBe(400);
    expect((await POST(new Request("http://x", { method: "POST", body: "{" }) as never)).status).toBe(400);
  });

  it("passes the deployer's guardrail refusal through with its violations", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] }, { status: 409 }));
    const res = await POST(req({ source: "hf", model: "openai/whisper-small" }));
    expect(res.status).toBe(409);
    expect((await res.json()).violations).toHaveLength(1);
  });

  it("stop passes the status through", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "stopped" }));
    expect(await (await STOP(req({}))).json()).toEqual({ phase: "stopped" });
  });
});

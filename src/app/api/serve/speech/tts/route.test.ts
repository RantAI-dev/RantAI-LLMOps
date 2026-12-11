// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  denied: null as Response | null,
  jobs: {} as Record<string, { id: string; kind?: string; status: string } | null>,
  models: [] as { jobId: string; path: string; kind: "asr" | "tts"; base: string }[],
  error: undefined as string | undefined,
}));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "hf_test_secret") }));
vi.mock("@/lib/finetune", () => ({ fetchTrainingJob: vi.fn(async (id: string) => m.jobs[id] ?? null) }));
vi.mock("@/lib/trained-speech-models", () => ({ locateTrainedSpeechModels: vi.fn(async () => ({ models: m.models, ...(m.error ? { error: m.error } : {}) })) }));

import { GET, POST } from "@/app/api/serve/speech/tts/route";
import { POST as STOP } from "@/app/api/serve/speech/tts/stop/route";

const req = (body?: unknown) =>
  new Request("http://x/api/serve/speech/tts", body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never;

const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/9/models/vits_tts_model";
const HF = { source: "hf", model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" };

describe("/api/serve/speech/tts", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    m.denied = null;
    m.jobs = {};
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
    expect((await POST(req({ models: [HF] }))).status).toBe(401);
    expect((await STOP(req({}))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("503 when the deployer is not configured, and GET says so", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    expect(await (await GET(req())).json()).toEqual({ configured: false, status: null });
    expect((await POST(req({ models: [HF] }))).status).toBe(503);
    expect((await STOP(req({}))).status).toBe(503);
  });

  it("HF token is injected server-side and never returned", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    const res = await POST(req({ models: [HF], device: "cpu" }));
    expect(res.status).toBe(202);
    expect(JSON.stringify(await res.json())).not.toContain("hf_test_secret");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://deployer:8097/engines/tts/deploy");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ models: [{ model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" }], device: "cpu", hfToken: "hf_test_secret" });
  });

  it("a fine-tune is served by the path found on disk, without a token", async () => {
    m.jobs["9"] = { id: "9", kind: "tts", status: "COMPLETE" };
    m.models = [{ jobId: "9", path: PATH, kind: "tts", base: "facebook/mms-tts-ind" }];
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    const res = await POST(req({ models: [HF, { source: "finetune", fineTuneJobId: "9", servedName: "mms-tts-ind-ft" }] }));
    expect(res.status).toBe(202);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.models).toEqual([
      { model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" },
      { model: PATH, servedName: "mms-tts-ind-ft" },
    ]);
    // the Hub model still needs the token
    expect(sent.hfToken).toBe("hf_test_secret");
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "starting" }, { status: 202 }));
    await POST(req({ models: [{ source: "finetune", fineTuneJobId: "9" }] }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty("hfToken");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).models[0].servedName).toBe("tts-9");
  });

  it("more than three models is 400", async () => {
    const four = [1, 2, 3, 4].map((i) => ({ ...HF, servedName: `m${i}` }));
    const res = await POST(req({ models: four }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/At most 3/);
    expect((await POST(req({ models: [] }))).status).toBe(400);
    expect((await POST(req({}))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fine-tune without a tts model is 400; a missing, unfinished or non-tts job is refused", async () => {
    m.jobs["9"] = { id: "9", kind: "tts", status: "COMPLETE" };
    const ft = { models: [{ source: "finetune", fineTuneJobId: "9" }] };
    expect((await POST(req(ft))).status).toBe(400);
    m.jobs["9"] = { id: "9", kind: "asr", status: "COMPLETE" };
    expect((await POST(req(ft))).status).toBe(400);
    m.jobs["9"] = { id: "9", kind: "tts", status: "RUNNING" };
    expect((await POST(req(ft))).status).toBe(409);
    m.jobs["9"] = null;
    expect((await POST(req(ft))).status).toBe(404);
    expect((await POST(req({ models: [{ source: "finetune", fineTuneJobId: "../x" }] }))).status).toBe(400);
    // an asr model on disk under the same job id is not a voice
    m.jobs["9"] = { id: "9", kind: "tts", status: "COMPLETE" };
    m.models = [{ jobId: "9", path: PATH, kind: "asr", base: "openai/whisper-small" }];
    expect((await POST(req(ft))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 502 with the locator error", async () => {
    m.jobs["9"] = { id: "9", kind: "tts", status: "COMPLETE" };
    m.error = "Could not scan the Transformer Lab volume: docker socket timeout";
    const res = await POST(req({ models: [{ source: "finetune", fineTuneJobId: "9" }] }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Could not scan/);
  });

  it("rejects a missing model, a bad repo id, an unknown source and bad JSON", async () => {
    expect((await POST(req({ models: [{ source: "hf" }] }))).status).toBe(400);
    expect((await POST(req({ models: [{ source: "hf", model: "not a repo" }] }))).status).toBe(400);
    expect((await POST(req({ models: [{ source: "url", model: "a/b" }] }))).status).toBe(400);
    expect((await POST(new Request("http://x", { method: "POST", body: "{" }) as never)).status).toBe(400);
  });

  it("passes the deployer's refusal and its violations through", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Insufficient host memory", violations: [{ code: "memory_low", message: "x" }] }, { status: 409 }));
    const res = await POST(req({ models: [HF] }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.violations).toHaveLength(1);
  });

  it("stop passes through to the deployer", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "stopped" }));
    const res = await STOP(req({}));
    expect(await res.json()).toEqual({ phase: "stopped" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://deployer:8097/engines/tts/stop");
  });
});

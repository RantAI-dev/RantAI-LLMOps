// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  denied: null as Response | null,
  jobs: [] as unknown[],
  located: { models: [] as unknown[], error: undefined as string | undefined },
}));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));
vi.mock("@/lib/finetune", () => ({ fetchTrainingJobs: vi.fn(async () => m.jobs) }));
vi.mock("@/lib/trained-speech-models", () => ({
  locateTrainedSpeechModels: vi.fn(async () => ({ models: m.located.models, ...(m.located.error ? { error: m.located.error } : {}) })),
}));

import { GET } from "@/app/api/serve/speech/models/route";

const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/42/models/whisper_asr_model";
const located = (over: Record<string, unknown> = {}) => ({
  jobId: "42",
  path: PATH,
  kind: "asr",
  base: "openai/whisper-small",
  language: "id",
  merged: true,
  werBefore: 0.1724,
  werAfter: 0.1487,
  createdAt: "2026-12-10T04:51:24",
  dtype: "bfloat16",
  modelType: "whisper",
  generation: { max_length: 448, suppress_tokens_count: 88 },
  weightsBytes: 483525680,
  files: ["model.safetensors", "config.json"],
  ...over,
});
const req = (qs = "") => new Request(`http://x/api/serve/speech/models${qs}`) as never;

describe("/api/serve/speech/models", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    m.denied = null;
    m.jobs = [];
    m.located = { models: [], error: undefined };
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async () => Response.json({ phase: "ready", model: PATH, servedName: "whisper-small-id" }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("401 when signed out", async () => {
    m.denied = new Response("no", { status: 401 });
    expect((await GET(req())).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("models route joins jobs with located models and marks served", async () => {
    m.jobs = [
      { id: "42", name: "whisper-id", status: "COMPLETE", progress: 100, kind: "asr", model: "openai/whisper-small" },
      { id: "7", name: "chat", status: "COMPLETE", progress: 100 },
    ];
    m.located.models = [located(), located({ jobId: "99", path: PATH.replace("42", "99") })];
    const body = await (await GET(req())).json();
    expect(body.error).toBeUndefined();
    expect(body.models).toHaveLength(1); // the chat job and the model without a job are left out
    expect(body.models[0]).toMatchObject({
      source: "finetune",
      jobId: "42",
      name: "whisper-id",
      status: "COMPLETE",
      base: "openai/whisper-small",
      kind: "asr",
      path: PATH,
      language: "id",
      werBefore: 0.1724,
      werAfter: 0.1487,
      dtype: "bfloat16",
      weightsBytes: 483525680,
      served: true,
    });
  });

  it("is not served when the engine serves something else or is not ready", async () => {
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "asr" }];
    m.located.models = [located()];
    fetchMock.mockImplementation(async () => Response.json({ phase: "starting", model: PATH }));
    expect((await (await GET(req())).json()).models[0].served).toBe(false);
    fetchMock.mockImplementation(async () => Response.json({ phase: "ready", model: "openai/whisper-small", servedName: "whisper-small" }));
    const body = await (await GET(req())).json();
    expect(body.models[0].served).toBe(false);
    // the Hugging Face model that is live is listed too
    expect(body.models.at(-1)).toMatchObject({ source: "hf", jobId: null, base: "openai/whisper-small", kind: "asr", served: true });
  });

  it("a COMPLETE job without a marker has path null", async () => {
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "asr", model: "openai/whisper-small" }];
    const body = await (await GET(req())).json();
    expect(body.models[0]).toMatchObject({ jobId: "42", path: null, base: "openai/whisper-small", served: false, dtype: null });
  });

  it("reports the locator error and still lists the jobs", async () => {
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "asr" }];
    m.located.error = "Could not scan the Transformer Lab volume: x";
    const body = await (await GET(req())).json();
    expect(body.error).toMatch(/Could not scan/);
    expect(body.models[0].path).toBeNull();
  });

  it("still answers when the engine status cannot be read", async () => {
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "asr" }];
    m.located.models = [located()];
    fetchMock.mockRejectedValue(new Error("down"));
    const body = await (await GET(req())).json();
    expect(body.models[0]).toMatchObject({ path: PATH, served: false });
  });

  it("details=1 adds generation and files", async () => {
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "asr" }];
    m.located.models = [located()];
    const plain = (await (await GET(req())).json()).models[0];
    expect(plain).not.toHaveProperty("generation");
    expect(plain).not.toHaveProperty("files");
    const full = (await (await GET(req("?details=1"))).json()).models[0];
    expect(full.generation).toEqual({ max_length: 448, suppress_tokens_count: 88 });
    expect(full.files).toEqual(["model.safetensors", "config.json"]);
  });

  it("does not ask the deployer for the engine status when there is none configured", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    m.jobs = [{ id: "42", name: "w", status: "COMPLETE", progress: 100, kind: "tts" }];
    const body = await (await GET(req())).json();
    expect(body.models[0]).toMatchObject({ kind: "tts", served: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists tts fine-tunes and the HF model rantai-tts serves, marked served by the tts status", async () => {
    const TTS_PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/9/models/vits_tts_model";
    m.jobs = [{ id: "9", name: "voice", status: "COMPLETE", progress: 100, kind: "tts", model: "facebook/mms-tts-ind" }];
    m.located.models = [located({ jobId: "9", path: TTS_PATH, kind: "tts", base: "facebook/mms-tts-ind", werBefore: null, werAfter: null })];
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/engines/tts/status")
        ? Response.json({ phase: "ready", models: [{ model: TTS_PATH, servedName: "ft" }, { model: "facebook/mms-tts-ind", servedName: "mms-tts-ind" }] })
        : Response.json({ phase: "idle", model: null })
    );
    const body = await (await GET(req())).json();
    expect(body.models).toHaveLength(2);
    expect(body.models[0]).toMatchObject({ source: "finetune", jobId: "9", kind: "tts", path: TTS_PATH, served: true });
    expect(body.models[1]).toMatchObject({ source: "hf", kind: "tts", name: "facebook/mms-tts-ind", base: "facebook/mms-tts-ind", served: true });
  });

  it("a stopped tts engine marks nothing served", async () => {
    const TTS_PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/9/models/vits_tts_model";
    m.jobs = [{ id: "9", name: "voice", status: "COMPLETE", progress: 100, kind: "tts" }];
    m.located.models = [located({ jobId: "9", path: TTS_PATH, kind: "tts" })];
    fetchMock.mockImplementation(async () => Response.json({ phase: "stopped", models: [{ model: TTS_PATH, servedName: "ft" }] }));
    const body = await (await GET(req())).json();
    expect(body.models).toHaveLength(1);
    expect(body.models[0]).toMatchObject({ kind: "tts", served: false });
  });
});

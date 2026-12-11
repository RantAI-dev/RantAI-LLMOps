// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  submit: vi.fn(async () => "job-9"),
  datasets: [{ dataset_id: "fleurs-id-train" }, { dataset_id: "indspeech-tts-150" }],
  baseProblem: null as string | null,
}));

vi.mock("@/lib/finetune", async (orig) => ({
  ...(await orig<typeof import("@/lib/finetune")>()),
  submitFinetune: m.submit,
  fetchLocalDatasets: vi.fn(async () => m.datasets),
}));
vi.mock("@/lib/gpu-metrics", () => ({ getGpuStatus: vi.fn(async () => ({ health: "ok" })) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "") }));
vi.mock("@/lib/asr-base", async (orig) => ({
  ...(await orig<typeof import("@/lib/asr-base")>()),
  asrBaseProblem: vi.fn(async () => m.baseProblem),
}));

import { POST } from "@/app/api/finetune/submit/route";

const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/finetune/submit", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
const asr = { method: "asr", baseModel: "openai/whisper-small", dataset: "fleurs-id-train", adaptorName: "whisper-id" };

describe("POST /api/finetune/submit with method asr", () => {
  beforeEach(() => {
    m.submit.mockClear();
    m.baseProblem = null;
  });

  it("accepts asr and starts the job", async () => {
    const res = await post({ ...asr, epochs: "2", language: "id", useLora: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jobId: "job-9" });
    expect(m.submit).toHaveBeenCalledOnce();
  });

  it("refuses a base that is not Whisper, with the reason", async () => {
    m.baseProblem = '"x/y" is not a Whisper model';
    const res = await post({ ...asr, baseModel: "x/y" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not a Whisper/);
    expect(m.submit).not.toHaveBeenCalled();
  });

  it("refuses out-of-range settings and a language that is not a code", async () => {
    const res = await post({ ...asr, epochs: 0, language: "Indonesian" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/epochs.*language/);
  });

  it("refuses a dataset that is not on this server and an http(s) URL", async () => {
    expect((await post({ ...asr, dataset: "nope" })).status).toBe(400);
    expect((await post({ ...asr, dataset: "https://example.com/a.zip" })).status).toBe(400);
    expect(m.submit).not.toHaveBeenCalled();
  });

  it("lets a Hugging Face id and an s3 prefix through without a lookup", async () => {
    expect((await post({ ...asr, dataset: "google/fleurs" })).status).toBe(200);
    expect((await post({ ...asr, dataset: "s3://corpus/speech/x/" })).status).toBe(200);
  });

  it("still rejects an unknown method", async () => {
    expect((await post({ ...asr, method: "whisper" })).status).toBe(400);
  });
});

const tts = { method: "tts", baseModel: "facebook/mms-tts-ind", dataset: "indspeech-tts-150", adaptorName: "voice-id" };

describe("POST /api/finetune/submit with method tts on an MMS base", () => {
  beforeEach(() => m.submit.mockClear());

  it("accepts it and starts the job", async () => {
    const res = await post({ ...tts, epochs: "200", batchSize: 16, learningRate: "2e-5" });
    expect(res.status).toBe(200);
    expect(m.submit).toHaveBeenCalledOnce();
    expect(m.submit.mock.calls[0]).toMatchObject([{ epochs: 200, learningRate: 0.00002 }]);
  });

  it("refuses out-of-range settings", async () => {
    expect((await post({ ...tts, epochs: 0 })).status).toBe(400);
    expect((await post({ ...tts, learningRate: 0.5 })).status).toBe(400);
    expect(m.submit).not.toHaveBeenCalled();
  });

  it("refuses an http(s) dataset and a dataset that is not on this server", async () => {
    expect((await post({ ...tts, dataset: "https://example.com/a.zip" })).status).toBe(400);
    expect((await post({ ...tts, dataset: "nope" })).status).toBe(400);
    expect(m.submit).not.toHaveBeenCalled();
  });

  it("lets a Hugging Face id and an s3 prefix through", async () => {
    expect((await post({ ...tts, dataset: "SEACrowd/indspeech_news_tts" })).status).toBe(200);
    expect((await post({ ...tts, dataset: "s3://corpus/speech/x/" })).status).toBe(200);
  });

  it("does not apply the speech rules to an Orpheus base", async () => {
    const res = await post({ ...tts, baseModel: "unsloth/orpheus-3b-0.1-ft", baseModelArchitecture: "OrpheusForConditionalGeneration", dataset: "bosonai/EmergentTTS-Eval", epochs: 0 });
    expect(res.status).toBe(200);
  });
});

// @vitest-environment node
import { promises as fs } from "node:fs";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tmp = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/bench-route-${process.pid}-${Date.now()}`;
  process.env.RANTAI_DATA_DIR = dir;
  return dir;
});

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "hf_test_secret") }));
const finetune = vi.hoisted(() => ({
  fetchTrainingJob: vi.fn(),
}));
vi.mock("@/lib/finetune", async (orig) => ({ ...(await orig<typeof import("@/lib/finetune")>()), fetchTrainingJob: finetune.fetchTrainingJob }));

import { GET, POST } from "@/app/api/serve/peregrine/bench/route";
import { listBenchmarks, setBenchAccuracy } from "@/lib/cpu-bench-store";
import type { PeregrineBenchStatus } from "@/lib/cpu-bench";

const post = (body: unknown) =>
  new Request("http://x/api/serve/peregrine/bench", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never;
const get = () => new Request("http://x/api/serve/peregrine/bench") as never;

const done = (over: Partial<PeregrineBenchStatus["result"] & object> = {}): PeregrineBenchStatus => ({
  phase: "done",
  message: "ok",
  error: null,
  startedAt: "2026-12-09T08:00:00.000Z",
  finishedAt: "2026-12-09T08:01:00.000Z",
  target: { source: "hf", label: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", fineTuneTag: null, file: "q4.gguf", quant: "Q4_K_M", fileBytes: 400, threads: 4, promptTokens: 512, tokens: 128, estimatedRamBytes: 1 },
  result: {
    prefillTokS: 800, decodeTokS: 40, ttftMsApprox: 640, peakRamBytes: 700_000_000, peakAnonBytes: 150_000_000, ramNeededBytes: 150_000_400, fileBytes: 400, file: "q4.gguf", quant: "Q4_K_M",
    simdTier: "neon", threads: 4, promptTokens: 512, tokens: 128, image: "img",
    startedAt: "2026-12-09T08:00:00.000Z", finishedAt: "2026-12-09T08:01:00.000Z", ...over,
  },
});

describe("/api/serve/peregrine/bench", () => {
  const fetchMock = vi.fn();
  beforeEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });
  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("says not configured on GET when there is no deployer", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    expect(await (await GET(get())).json()).toEqual({ configured: false, status: null, savedId: null });
  });

  it("keeps a finished result once, however many times it is read", async () => {
    fetchMock.mockImplementation(async () => Response.json(done()));
    const first = await (await GET(get())).json();
    expect(first.status.phase).toBe("done");
    expect(first.savedId).toMatch(/^[0-9a-f]{32}$/);
    const again = await (await GET(get())).json();
    expect(again.savedId).toBe(first.savedId);

    const saved = await listBenchmarks();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      machine: { kind: "box" },
      model: { label: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "q4.gguf", quant: "Q4_K_M", fileBytes: 400 },
      result: { prefillTokS: 800, decodeTokS: 40, ttftMsApprox: 640, peakRamBytes: 700_000_000, peakAnonBytes: 150_000_000, ramNeededBytes: 150_000_400, threads: 4, promptTokens: 512, tokens: 128 },
    });
  });

  it("does not overwrite a record whose accuracy was linked after it was kept", async () => {
    fetchMock.mockImplementation(async () => Response.json(done()));
    const { savedId } = await (await GET(get())).json();
    await setBenchAccuracy(savedId, { kind: "classification", dataset: "3 rows · 00000000", cpuRunId: "a", refRunId: "b", cpuScore: 0.8, refScore: 0.9, metric: "Accuracy" });
    await GET(get());
    expect((await listBenchmarks())[0]).toMatchObject({ accuracy: { cpuScore: 0.8 } });
  });

  it("stores a new benchmark of the same file as another record (different start time)", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json(done()));
    await GET(get());
    fetchMock.mockImplementationOnce(async () => Response.json(done({ startedAt: "2026-12-09T09:00:00.000Z", finishedAt: "2026-12-09T09:01:00.000Z" })));
    await GET(get());
    expect(await listBenchmarks()).toHaveLength(2);
  });

  it("keeps nothing while running, idle or failed", async () => {
    for (const phase of ["idle", "running", "failed"] as const) {
      fetchMock.mockImplementationOnce(async () => Response.json({ ...done(), phase, result: null }));
      const body = await (await GET(get())).json();
      expect(body.savedId).toBeNull();
    }
    expect(await listBenchmarks()).toHaveLength(0);
  });

  it("passes a deployer failure through on GET", async () => {
    fetchMock.mockRejectedValueOnce(new Error("down"));
    const res = await GET(get());
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ configured: true, status: null });
  });

  it("forwards an hf benchmark with the server-side HF token and passes 202 / 409 / 404 through", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "downloading" }, { status: 202 }));
    const ok = await POST(post({ source: "hf", hfRepo: "a/b", hfFile: "m-Q4_K_M.gguf", fileSizeBytes: 5, threads: 4, promptTokens: 512, tokens: 128 }));
    expect(ok.status).toBe(202);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://deployer:8097/engines/peregrine/bench");
    expect(JSON.parse(init.body)).toMatchObject({ source: "hf", hfRepo: "a/b", hfFile: "m-Q4_K_M.gguf", hfToken: "hf_test_secret", threads: 4 });

    fetchMock.mockResolvedValueOnce(Response.json({ error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] }, { status: 409 }));
    const blocked = await POST(post({ source: "hf", hfRepo: "a/b", hfFile: "big.gguf" }));
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).violations[0].code).toBe("memory_low");

    fetchMock.mockResolvedValueOnce(Response.json({ error: "Another engine operation (deploy:peregrine:x) is already in progress." }, { status: 409 }));
    expect((await POST(post({ source: "served" }))).status).toBe(409);
  });

  it("resolves the export tag of a fine-tune on the server and never forwards the job id or a token", async () => {
    finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34-1111", name: "ask", status: "COMPLETE", kind: undefined });
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "copying" }, { status: 202 }));
    const res = await POST(post({ source: "finetune", fineTuneJobId: "ab12cd34-1111", quant: "q4_k_m" }));
    expect(res.status).toBe(202);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ source: "finetune", fineTuneTag: "rantai-ask-ab12cd34", quant: "q4_k_m" });
    expect(sent).not.toHaveProperty("hfToken");
    expect(sent).not.toHaveProperty("fineTuneJobId");
  });

  it("refuses an unfinished or non-text fine-tune, a bad quant, a bad job id and an unknown source before calling the deployer", async () => {
    finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34", name: "ask", status: "RUNNING" });
    expect((await POST(post({ source: "finetune", fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(409);
    finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34", name: "ask", status: "COMPLETE", kind: "tts" });
    expect((await POST(post({ source: "finetune", fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(422);
    finetune.fetchTrainingJob.mockResolvedValue(null);
    expect((await POST(post({ source: "finetune", fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(404);
    expect((await POST(post({ source: "finetune", fineTuneJobId: "ab12cd34", quant: "q2" }))).status).toBe(400);
    expect((await POST(post({ source: "finetune", fineTuneJobId: "../x", quant: "q4_k_m" }))).status).toBe(400);
    expect((await POST(post({ source: "nope" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 on POST without a deployer", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    expect((await POST(post({ source: "served" }))).status).toBe(503);
  });
});

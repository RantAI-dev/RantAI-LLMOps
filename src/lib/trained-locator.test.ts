// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ runHostScript: vi.fn() }));
vi.mock("@/lib/host-runner", () => host);

import { locateTrainedAdapters } from "@/lib/trained-adapters";
import { locateTrainedSpeechModels } from "@/lib/trained-speech-models";

const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/42/models/m";

describe("locating trained models", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    vi.stubEnv("DEPLOYER_TOKEN", "");
    vi.stubEnv("DUO_DEPLOYER_TOKEN", "");
    vi.stubEnv("HOST_RUNNER", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const configure = () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
  };

  it("uses the deployer when it is configured", async () => {
    configure();
    vi.stubEnv("HOST_RUNNER", "sidecar");
    fetchMock.mockResolvedValue(Response.json({ kind: "speech", models: [{ jobId: "42", path: PATH, kind: "asr", base: "a/b" }], truncated: false }));
    const out = await locateTrainedSpeechModels();
    expect(out.error).toBeUndefined();
    expect(out.models.map((x) => x.jobId)).toEqual(["42"]);
    expect(fetchMock.mock.calls[0][0]).toBe("http://deployer:8097/models/trained/speech");
    expect(host.runHostScript).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(Response.json({ kind: "adapters", models: [{ jobId: "1", path: PATH, base: "x/y" }] }));
    expect((await locateTrainedAdapters()).models).toEqual([{ jobId: "1", path: PATH, base: "x/y" }]);
    expect(fetchMock.mock.calls[1][0]).toBe("http://deployer:8097/models/trained/adapters");
  });

  it("reports a failed deployer scan as an error, not an empty list", async () => {
    configure();
    fetchMock.mockImplementation(async () => Response.json({ error: "Could not scan the Transformer Lab volume: x" }, { status: 502 }));
    const out = await locateTrainedSpeechModels();
    expect(out.models).toEqual([]);
    expect(out.error).toMatch(/Could not scan/);
    expect((await locateTrainedAdapters()).error).toMatch(/Could not scan/);
  });

  it("falls back to the host runner outside sidecar mode", async () => {
    host.runHostScript.mockResolvedValueOnce({ stdout: `asr|openai/whisper-small|${PATH}\n`, stderr: "" });
    const out = await locateTrainedSpeechModels();
    expect(out.error).toBeUndefined();
    expect(out.models[0]).toMatchObject({ jobId: "42", kind: "asr", base: "openai/whisper-small", path: PATH, dtype: null, weightsBytes: 0 });
    host.runHostScript.mockResolvedValueOnce({ stdout: `Qwen/Qwen3-4B|/home/x/.transformerlab/orgs/t/workspace/jobs/9/models/m\n`, stderr: "" });
    expect((await locateTrainedAdapters()).models).toEqual([{ jobId: "9", path: "/home/x/.transformerlab/orgs/t/workspace/jobs/9/models/m", base: "Qwen/Qwen3-4B" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failing host runner outside sidecar mode is an empty list, as before", async () => {
    host.runHostScript.mockRejectedValue(new Error("no wsl"));
    expect(await locateTrainedSpeechModels()).toEqual({ models: [] });
  });

  it("sidecar without deployer returns an explanatory error, not an empty list", async () => {
    vi.stubEnv("HOST_RUNNER", "sidecar");
    const out = await locateTrainedSpeechModels();
    expect(out.models).toEqual([]);
    expect(out.error).toMatch(/needs rantai-deployer/);
    expect((await locateTrainedAdapters()).error).toMatch(/needs rantai-deployer/);
    expect(host.runHostScript).not.toHaveBeenCalled();
  });
});

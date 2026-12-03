// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));

const ollama = vi.hoisted(() => ({
  ollamaUp: vi.fn(async () => true),
  listOllamaModels: vi.fn(),
  listLoadedOllamaModels: vi.fn(),
  loadOllamaModel: vi.fn(),
  unloadOllamaModel: vi.fn(),
}));
vi.mock("@/lib/ollama", () => ollama);

import { GET, POST } from "@/app/api/serve/ollama/route";
import { GIB } from "@/lib/engine-deployer-types";

const req = (body?: unknown) =>
  new Request(
    "http://x/api/serve/ollama",
    body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  ) as never;

describe("/api/serve/ollama", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    ollama.ollamaUp.mockResolvedValue(true);
    ollama.listOllamaModels.mockResolvedValue([
      { id: "qwen2.5:3b-instruct", name: "qwen2.5:3b-instruct", sizeMb: 2048, capabilities: ["completion"] },
      { id: "bge-m3:latest", name: "bge-m3:latest", sizeMb: 600, capabilities: ["embedding"] },
    ]);
    ollama.listLoadedOllamaModels.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("GET returns installed and loaded models", async () => {
    ollama.listLoadedOllamaModels.mockResolvedValue([
      { name: "qwen2.5:3b-instruct", sizeBytes: 2 * GIB, sizeVramBytes: 2 * GIB, expiresAt: null },
    ]);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.available).toBe(true);
    expect(body.installed).toHaveLength(2);
    expect(body.loaded).toHaveLength(1);
  });

  it("POST rejects unknown model with 404 and blocks load with 409 when 8 GiB memory buffer would be violated", async () => {
    expect((await POST(req({ action: "load", model: "missing:latest" }))).status).toBe(404);

    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    fetchMock.mockResolvedValueOnce(
      Response.json({
        memory: { availableBytes: 9 * GIB, reservedBufferBytes: 8 * GIB, allocatableBytes: 1 * GIB },
        guardrails: { minFreeMemoryGiB: 8 },
      })
    );

    const blocked = await POST(req({ action: "load", model: "qwen2.5:3b-instruct" }));
    expect(blocked.status).toBe(409);
    expect(ollama.loadOllamaModel).not.toHaveBeenCalled();
  });

  it("POST loads and unloads models (handling embedding models via isEmbedding)", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");

    const loaded = await POST(req({ action: "load", model: "bge-m3:latest" }));
    expect(loaded.status).toBe(200);
    expect(ollama.loadOllamaModel).toHaveBeenCalledWith("bge-m3:latest", { isEmbedding: true });

    const unloaded = await POST(req({ action: "unload", model: "qwen2.5:3b-instruct" }));
    expect(unloaded.status).toBe(200);
    expect(ollama.unloadOllamaModel).toHaveBeenCalledWith("qwen2.5:3b-instruct", { isEmbedding: false });
  });
});

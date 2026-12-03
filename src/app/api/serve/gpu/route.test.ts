// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "hf_gpu_secret") }));

import { GET, POST } from "@/app/api/serve/gpu/route";

const getReq = (engine: string) =>
  ({ nextUrl: new URL(`http://x/api/serve/gpu?engine=${engine}`), headers: new Headers() }) as never;

const postReq = (body: unknown) =>
  new Request("http://x/api/serve/gpu", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as never;

describe("/api/serve/gpu", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("validates engine query param and returns status on GET", async () => {
    expect((await GET(getReq("ollama"))).status).toBe(400);

    fetchMock.mockResolvedValueOnce(Response.json({ engine: "vllm", phase: "idle" }));
    const ok = await GET(getReq("vllm"));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ configured: true, status: { engine: "vllm", phase: "idle" } });
    expect(fetchMock.mock.calls[0][0]).toBe("http://deployer:8097/engines/vllm/status");
  });

  it("forwards POST deploy with server-side HF token and preserves 202 / 409", async () => {
    expect((await POST(postReq({ engine: "peregrine", baseModel: "a/b" }))).status).toBe(400);

    fetchMock.mockResolvedValueOnce(Response.json({ engine: "sglang", phase: "recreating" }, { status: 202 }));
    const ok = await POST(
      postReq({ engine: "sglang", baseModel: "Qwen/Qwen2.5-0.5B-Instruct", servedName: "base", gpuUtil: 0.4 })
    );
    expect(ok.status).toBe(202);
    expect(fetchMock.mock.calls[0][0]).toBe("http://deployer:8097/engines/sglang/deploy");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).hfToken).toBe("hf_gpu_secret");

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] }, { status: 409 })
    );
    const blocked = await POST(postReq({ engine: "vllm", baseModel: "Qwen/Qwen2.5-32B", gpuUtil: 0.5 }));
    expect(blocked.status).toBe(409);
  });
});

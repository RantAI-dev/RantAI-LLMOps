// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
vi.mock("@/lib/settings-store", () => ({ getHfToken: vi.fn(async () => "hf_test_secret") }));

import { GET, POST } from "@/app/api/serve/peregrine/route";

const req = (body?: unknown) =>
  new Request(
    "http://x/api/serve/peregrine",
    body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  ) as never;

describe("/api/serve/peregrine", () => {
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

  it("returns configured:false on GET when deployer is unset", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false, status: null });
  });

  it("forwards POST deploy with server-side HF token and passes 202 / 409 through", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ phase: "fetching" }, { status: 202 }));
    const ok = await POST(
      req({ hfRepo: "unsloth/Qwen3-1.7B-GGUF", hfFile: "Qwen3-1.7B-Q4_K_M.gguf", alias: "qwen3-1.7b", threads: 6 })
    );
    expect(ok.status).toBe(202);
    const forwardedBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(forwardedBody.hfToken).toBe("hf_test_secret");

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] }, { status: 409 })
    );
    const blocked = await POST(req({ hfRepo: "a/b", hfFile: "big.gguf" }));
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).violations[0].code).toBe("memory_low");
  });
});

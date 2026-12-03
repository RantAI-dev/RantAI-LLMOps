// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));

import { POST } from "@/app/api/serve/control/route";

const req = (body: unknown) =>
  new Request("http://x/api/serve/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as never;

describe("POST /api/serve/control", () => {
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

  it("returns 503 when deployer is not configured", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const res = await POST(req({ engine: "peregrine", action: "stop" }));
    expect(res.status).toBe(503);
  });

  it("validates engine and action before calling deployer", async () => {
    expect((await POST(req({ engine: "bogus", action: "stop" }))).status).toBe(400);
    expect((await POST(req({ engine: "peregrine", action: "restart" }))).status).toBe(400);
    expect((await POST(req("{bad-json"))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards valid start/stop requests and passes 409 guardrail violations through", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, engine: "peregrine", action: "stop" }));
    const ok = await POST(req({ engine: "peregrine", action: "stop" }));
    expect(ok.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe("http://deployer:8097/engines/stop");

    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] },
        { status: 409 }
      )
    );
    const blocked = await POST(req({ engine: "vllm", action: "start" }));
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      error: "Insufficient host memory",
      violations: [{ code: "memory_low", message: "low" }],
    });
  });
});

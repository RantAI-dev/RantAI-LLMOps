// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));

import { GET } from "@/app/api/serve/capacity/route";

const req = () => new Request("http://x/api/serve/capacity") as never;

describe("GET /api/serve/capacity", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("returns configured:false gracefully when deployer is unset", async () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DEPLOYER_TOKEN", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_TOKEN", "");

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false, reachable: false, capacity: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns live capacity from rantai-deployer", async () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    fetchMock.mockResolvedValue(Response.json({ ts: "2026-12-03T00:00:00Z", engines: [] }));

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      configured: true,
      reachable: true,
      capacity: { ts: "2026-12-03T00:00:00Z", engines: [] },
    });
  });

  it("degrades to reachable:false when deployer is down", async () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.configured).toBe(true);
    expect(body.reachable).toBe(false);
    expect(body.error).toMatch(/not reachable/);
  });
});

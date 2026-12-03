// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeployerClientError, engineDeployerCall, engineDeployerConfigured, resolveDeployerConfig } from "@/lib/deployer-client";

describe("deployer-client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("prefers DEPLOYER_URL/DEPLOYER_TOKEN and falls back to legacy DUO_DEPLOYER_*", () => {
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DEPLOYER_TOKEN", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_TOKEN", "");
    expect(engineDeployerConfigured()).toBe(false);

    vi.stubEnv("DUO_DEPLOYER_URL", "http://duo-deployer:8097/");
    vi.stubEnv("DUO_DEPLOYER_TOKEN", "legacy-token-12345678901234567890");
    expect(resolveDeployerConfig()).toEqual({
      url: "http://duo-deployer:8097",
      token: "legacy-token-12345678901234567890",
    });

    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097/");
    vi.stubEnv("DEPLOYER_TOKEN", "unified-token-12345678901234567890");
    expect(resolveDeployerConfig()).toEqual({
      url: "http://deployer:8097",
      token: "unified-token-12345678901234567890",
    });
  });

  it("forwards bearer auth and preserves guardrail violations on 409", async () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json(
        { error: "Insufficient host memory", violations: [{ code: "memory_low", message: "low" }] },
        { status: 409 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(engineDeployerCall("/engines/start", { engine: "peregrine" })).rejects.toMatchObject({
      status: 409,
      message: "Insufficient host memory",
      violations: [{ code: "memory_low", message: "low" }],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://deployer:8097/engines/start",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer secret-token-12345678901234567890" }),
      })
    );
  });

  it("maps 401 and network errors to 502 DeployerClientError", async () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "bad-token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 })));
    await expect(engineDeployerCall("/capacity")).rejects.toBeInstanceOf(DeployerClientError);
    await expect(engineDeployerCall("/capacity")).rejects.toMatchObject({ status: 502 });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    await expect(engineDeployerCall("/capacity")).rejects.toMatchObject({ status: 502 });
  });
});

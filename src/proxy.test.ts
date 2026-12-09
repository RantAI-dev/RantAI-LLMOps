// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The gate reads its env when the module loads, so each test loads a fresh copy under the env it needs. */
async function loadProxy() {
  vi.resetModules();
  return (await import("@/proxy")).proxy;
}

const call = (proxy: (r: NextRequest) => Promise<Response>, path: string, init: { method?: string; cookie?: string } = {}) =>
  proxy(new NextRequest(`http://llmops.test${path}`, { method: init.method ?? "GET", headers: init.cookie ? { cookie: init.cookie } : {} }));

describe("login gate (src/proxy.ts)", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_PASSWORD", "a-long-unguessable-test-password");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret-0123456789");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("lets the signed export download through without a session (GET, that exact path)", async () => {
    const proxy = await loadProxy();
    const res = await call(proxy, "/api/edge/artifacts/download?tag=rantai-x-1&quant=q4_k_m&exp=1&sig=abc");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("still needs a login everywhere else, including the other edge routes and look-alike paths", async () => {
    const proxy = await loadProxy();
    for (const path of [
      "/api/edge/artifacts/sign",
      "/api/edge/artifacts/download/extra",
      "/api/edge/artifacts/downloads",
      "/api/edge/machines",
      "/api/edge/benchmarks",
      "/api/serve/peregrine/bench",
      "/api/serve/peregrine",
      "/deploy?tab=edge",
    ]) {
      const res = await call(proxy, path);
      expect(res.headers.get("x-middleware-next"), path).toBeNull();
      expect([401, 307], path).toContain(res.status);
    }
  });

  it("does not open the download path to other methods", async () => {
    const proxy = await loadProxy();
    const res = await call(proxy, "/api/edge/artifacts/download", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("lets a logged-in session through as before", async () => {
    vi.resetModules();
    const { sessionToken, AUTH_COOKIE } = await import("@/lib/auth");
    const proxy = (await import("@/proxy")).proxy;
    const res = await call(proxy, "/api/edge/machines", { cookie: `${AUTH_COOKIE}=${await sessionToken()}` });
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn() }));
vi.mock("@/lib/demo", () => ({ DEMO_MODE: false }));
vi.mock("@/lib/deployer-client", () => ({
  engineDeployerConfigured: vi.fn(() => true),
  engineDeployerCall: vi.fn(),
}));
vi.mock("@/lib/inference-engines", () => ({ listEngines: vi.fn(async () => []) }));

import { guardApi } from "@/lib/auth";
import { engineDeployerCall } from "@/lib/deployer-client";
import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(guardApi).mockResolvedValue(null);
});

describe("settings diagnostics API", () => {
  it("enforces guardApi auth before probing host/inspector", async () => {
    vi.mocked(guardApi).mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    const res = await GET(new NextRequest("http://app/api/settings/diagnostics"));
    expect(res.status).toBe(401);
    expect(engineDeployerCall).not.toHaveBeenCalled();
  });

  it("returns sanitized Linux runtime, inspector mount status, and no-store header", async () => {
    vi.mocked(engineDeployerCall)
      .mockResolvedValueOnce({ status: 200, json: null })
      .mockResolvedValueOnce({
        status: 200,
        json: { ok: true, volumes: { tl: true, ollama: true, hf: false }, dockerSocketMounted: false },
      });
    const res = await GET(new NextRequest("http://app/api/settings/diagnostics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.runtime.arch).toBeTruthy();
    expect(body.inspector).toEqual({
      ok: true,
      volumes: { tl: true, ollama: true, hf: false },
      dockerSocketMounted: false,
    });
  });
});

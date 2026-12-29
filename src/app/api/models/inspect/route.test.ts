// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn() }));
vi.mock("@/lib/demo", () => ({ DEMO_MODE: false }));
vi.mock("@/lib/model-inspector-source", () => ({ resolveInspectionSource: vi.fn() }));
vi.mock("@/lib/deployer-client", () => ({ engineDeployerCall: vi.fn(), DeployerClientError: class extends Error {} }));
import { guardApi } from "@/lib/auth";
import { resolveInspectionSource } from "@/lib/model-inspector-source";
import { engineDeployerCall } from "@/lib/deployer-client";
import { InspectionError } from "@/lib/model-inspector";
import { GET } from "./route";
const req = (q: string) => new NextRequest(`http://app/api/models/inspect?${q}`);
beforeEach(() => { vi.resetAllMocks(); vi.mocked(guardApi).mockResolvedValue(null); });
describe("inspection BFF", () => {
  it("authenticates before artifact lookup", async () => {
    vi.mocked(guardApi).mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    expect((await GET(req("modelId=x"))).status).toBe(401); expect(resolveInspectionSource).not.toHaveBeenCalled(); expect(engineDeployerCall).not.toHaveBeenCalled();
  });
  it("rejects browser paths, URLs and unregistered candidate IDs", async () => {
    expect((await GET(req("modelId=x&path=/etc/passwd"))).status).toBe(400);
    expect((await GET(req("modelId=x&url=https://evil"))).status).toBe(400);
    vi.mocked(resolveInspectionSource).mockRejectedValue(new InspectionError("MODEL_MISSING", 404));
    expect((await GET(req("modelId=not-registered"))).status).toBe(404); expect(engineDeployerCall).not.toHaveBeenCalled();
  });
  it("uses only resolved source, preserves no-store, never leaks backend errors", async () => {
    vi.mocked(resolveInspectionSource).mockResolvedValue({ kind: "ollama", tag: "real:latest" });
    vi.mocked(engineDeployerCall).mockResolvedValue({ status: 200, json: { tensorCount: 1 } });
    const response = await GET(req("modelId=real:latest")); expect(response.headers.get("Cache-Control")).toBe("no-store"); expect(await response.json()).toEqual({ tensorCount: 1 });
    vi.mocked(engineDeployerCall).mockRejectedValue(new Error("/root/private token=secret"));
    const failure = await GET(req("modelId=real:latest")); expect(await failure.text()).not.toContain("secret");
  });
  it("re-resolves candidate registry membership for heatmap comparison before deployer", async () => {
    vi.mocked(resolveInspectionSource).mockResolvedValueOnce({ kind: "ollama", tag: "base:latest" }).mockRejectedValueOnce(new InspectionError("MODEL_MISSING", 404));
    const response = await GET(req("modelId=base&action=tile&tensor=x&candidateId=removed"));
    expect(response.status).toBe(404); expect(resolveInspectionSource).toHaveBeenNthCalledWith(2, "removed"); expect(engineDeployerCall).not.toHaveBeenCalled();
    vi.mocked(guardApi).mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    expect((await GET(req("modelId=base&action=tile&tensor=x"))).status).toBe(401);
  });
});

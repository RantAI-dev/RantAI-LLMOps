// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
const finetune = vi.hoisted(() => ({ fetchTrainingJob: vi.fn() }));
vi.mock("@/lib/finetune", async (orig) => ({ ...(await orig<typeof import("@/lib/finetune")>()), fetchTrainingJob: finetune.fetchTrainingJob }));

import { GET as download } from "@/app/api/edge/artifacts/download/route";
import { POST as sign } from "@/app/api/edge/artifacts/sign/route";
import { signExportLink } from "@/lib/edge-link";

const TAG = "rantai-ask-ab12cd34";
const SECRET = "edge-link-test-secret";

const signReq = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://llmops.test/api/edge/artifacts/sign", { method: "POST", headers: { "Content-Type": "application/json", host: "llmops.test", ...headers }, body: JSON.stringify(body) });
const dlReq = (qs: string, signal?: AbortSignal) => new NextRequest(`http://llmops.test/api/edge/artifacts/download?${qs}`, { signal });
const qsOf = (p: { tag: string; quant: string; exp: number; sig: string }) => new URLSearchParams({ tag: p.tag, quant: p.quant, exp: String(p.exp), sig: p.sig }).toString();

describe("signed export link routes", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv("EDGE_LINK_SECRET", SECRET);
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "secret-token-12345678901234567890");
    vi.stubEnv("PUBLIC_BASE_URL", "");
    vi.stubGlobal("fetch", fetchMock);
    finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34-9999", name: "ask", status: "COMPLETE" });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe("POST /sign", () => {
    it("returns a link on the request's own host that verifies, expiring in an hour", async () => {
      const res = await sign(signReq({ fineTuneJobId: "ab12cd34-9999", quant: "q4_k_m" }));
      expect(res.status).toBe(200);
      const body = await res.json();
      const url = new URL(body.url);
      expect(url.origin).toBe("http://llmops.test");
      expect(url.pathname).toBe("/api/edge/artifacts/download");
      expect(url.searchParams.get("tag")).toBe(TAG);
      expect(url.searchParams.get("quant")).toBe("q4_k_m");
      expect(Number(url.searchParams.get("exp")) * 1000).toBe(body.expiresAt);
      expect(body.expiresAt - Date.now()).toBeGreaterThan(3590_000);
      expect(body.expiresAt - Date.now()).toBeLessThanOrEqual(3600_000);
      // the link it made works
      fetchMock.mockResolvedValueOnce(new Response("x", { status: 200 }));
      expect((await download(dlReq(url.searchParams.toString()))).status).toBe(200);
    });

    it("prefers PUBLIC_BASE_URL, and honours X-Forwarded-* from a reverse proxy", async () => {
      vi.stubEnv("PUBLIC_BASE_URL", "https://llmops.example.org/");
      expect(new URL((await (await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "f16" }))).json()).url).origin).toBe("https://llmops.example.org");
      vi.stubEnv("PUBLIC_BASE_URL", "");
      const viaProxy = await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "f16" }, { "x-forwarded-host": "edge.corp:8443", "x-forwarded-proto": "https" }));
      expect(new URL((await viaProxy.json()).url).origin).toBe("https://edge.corp:8443");
    });

    it("refuses an unfinished job (409), a non-text job (422), an unknown job (404), bad input (400), and a missing secret (503)", async () => {
      finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34", name: "ask", status: "RUNNING" });
      expect((await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(409);
      finetune.fetchTrainingJob.mockResolvedValue({ id: "ab12cd34", name: "ask", status: "COMPLETE", kind: "tts" });
      expect((await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(422);
      finetune.fetchTrainingJob.mockResolvedValue(null);
      expect((await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(404);
      expect((await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "q2" }))).status).toBe(400);
      expect((await sign(signReq({ fineTuneJobId: "../x", quant: "q4_k_m" }))).status).toBe(400);
      vi.stubEnv("EDGE_LINK_SECRET", "");
      vi.stubEnv("AUTH_SECRET", "");
      vi.stubEnv("NODE_ENV", "production");
      expect((await sign(signReq({ fineTuneJobId: "ab12cd34", quant: "q4_k_m" }))).status).toBe(503);
    });
  });

  describe("GET /download (no login: the signature is the credential)", () => {
    const fresh = () => signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET);

    it("is 401 without a signature, with a forged one, with a changed character, and when expired; nothing reaches the deployer", async () => {
      const p = fresh();
      expect((await download(dlReq(""))).status).toBe(401);
      expect((await download(dlReq(`tag=${TAG}&quant=q4_k_m`))).status).toBe(401);
      expect((await download(dlReq(qsOf({ ...p, sig: "A".repeat(43) })))).status).toBe(401);
      expect((await download(dlReq(qsOf({ ...p, tag: "rantai-ask-ab12cd35" })))).status).toBe(401);
      expect((await download(dlReq(qsOf({ ...p, quant: "q8_0" })))).status).toBe(401);
      const expired = signExportLink({ tag: TAG, quant: "q4_k_m" }, SECRET, Date.now() - 2 * 3600_000);
      expect((await download(dlReq(qsOf(expired)))).status).toBe(401);
      const otherSecret = signExportLink({ tag: TAG, quant: "q4_k_m" }, "someone-elses-secret");
      expect((await download(dlReq(qsOf(otherSecret)))).status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("with a valid signature, streams the file from the deployer with its length and a file name, using the deployer token", async () => {
      fetchMock.mockResolvedValueOnce(new Response("GGUFDATA", { status: 200, headers: { "content-length": "8", "content-disposition": `attachment; filename="${TAG}.q4_k_m.gguf"` } }));
      const res = await download(dlReq(qsOf(fresh())));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("GGUFDATA");
      expect(res.headers.get("content-length")).toBe("8");
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(res.headers.get("content-disposition")).toContain(`${TAG}.q4_k_m.gguf`);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe(`http://deployer:8097/artifacts/finetune?tag=${TAG}&quant=q4_k_m`);
      expect(init.headers.Authorization).toMatch(/^Bearer /);
    });

    it("passes the deployer's refusal on (404 no such export, 409 busy) and never leaks its token", async () => {
      fetchMock.mockResolvedValueOnce(Response.json({ error: `${TAG} has no q4_k_m export.` }, { status: 404 }));
      const gone = await download(dlReq(qsOf(fresh())));
      expect(gone.status).toBe(404);
      fetchMock.mockResolvedValueOnce(Response.json({ error: "Another export download is in progress." }, { status: 409 }));
      expect((await download(dlReq(qsOf(fresh())))).status).toBe(409);
      fetchMock.mockRejectedValueOnce(new Error("down"));
      const down = await download(dlReq(qsOf(fresh())));
      expect(down.status).toBe(502);
      expect(await down.text()).not.toContain("secret-token");
    });

    it("is 503 when no secret is configured", async () => {
      vi.stubEnv("EDGE_LINK_SECRET", "");
      vi.stubEnv("AUTH_SECRET", "");
      vi.stubEnv("NODE_ENV", "production");
      expect((await download(dlReq(qsOf(fresh())))).status).toBe(503);
    });
  });
});

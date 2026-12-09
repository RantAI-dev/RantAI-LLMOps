// @vitest-environment node
import { promises as fs } from "node:fs";

import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tmp = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/edge-mach-${process.pid}-${Date.now()}`;
  process.env.RANTAI_DATA_DIR = dir;
  return dir;
});
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
const lookup = vi.hoisted(() => ({ dns: vi.fn(async () => [{ address: "203.0.113.5" }]) }));
vi.mock("node:dns/promises", () => ({ lookup: lookup.dns }));

import { GET, POST } from "@/app/api/edge/machines/route";
import { DELETE, PATCH } from "@/app/api/edge/machines/[id]/route";
import { POST as PROBE } from "@/app/api/edge/machines/[id]/probe/route";

const SECRET_TOKEN = "tok_super_secret_value_123";
const body = (method: string, b: unknown) => new Request("http://x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const list = async () => (await (await GET(new NextRequest("http://x/api/edge/machines"))).json()).machines as Array<Record<string, unknown>>;

async function add(over: Record<string, unknown> = {}) {
  const res = await POST(body("POST", { name: "Pi", url: "http://192.168.1.20:8201", notes: "lab", ...over }) as never);
  return { res, json: (await res.json()) as { machine?: Record<string, unknown>; error?: string } };
}

describe("/api/edge/machines", () => {
  const fetchMock = vi.fn();
  beforeEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });
  afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

  it("adds and lists machines; the token never comes back, only hasToken", async () => {
    const { res, json } = await add({ token: SECRET_TOKEN });
    expect(res.status).toBe(201);
    expect(json.machine).toMatchObject({ name: "Pi", url: "http://192.168.1.20:8201", notes: "lab", hasToken: true });
    expect(JSON.stringify(json)).not.toContain(SECRET_TOKEN);

    const machines = await list();
    expect(machines).toHaveLength(1);
    expect(machines[0]).toMatchObject({ hasToken: true });
    expect(JSON.stringify(machines)).not.toContain(SECRET_TOKEN);
    expect(machines[0]).not.toHaveProperty("token");

    // an edit's reply does not carry it either, and a machine without one says so
    const id = json.machine!.id as string;
    const patched = await PATCH(body("PATCH", { name: "Pi 2" }) as never, ctx(id));
    expect(JSON.stringify(await patched.json())).not.toContain(SECRET_TOKEN);
    expect((await add()).json.machine).toMatchObject({ hasToken: false });
  });

  it("normalises the URL and refuses internal hosts, credentials, paths and bad input", async () => {
    expect((await add({ url: "http://10.0.0.7:8201/" })).json.machine).toMatchObject({ url: "http://10.0.0.7:8201" });
    for (const url of ["http://localhost:8201", "http://127.0.0.1:8201", "http://169.254.169.254", "http://peregrine:8201", "http://rantai-peregrine:8201", "http://[::1]:8201", "http://u:p@10.0.0.1", "http://10.0.0.1/x", "ftp://10.0.0.1", "nope", ""]) {
      const { res } = await add({ url });
      expect(res.status, url).toBe(400);
    }
    expect((await add({ name: "" })).res.status).toBe(400);
    expect((await add({ name: "x".repeat(81) })).res.status).toBe(400);
    expect((await add({ notes: "x".repeat(501) })).res.status).toBe(400);
    expect((await add({ token: "has space" })).res.status).toBe(400);
    expect(await list()).toHaveLength(1);
  });

  it("allows an internal host when EDGE_ALLOW_INTERNAL=true", async () => {
    vi.stubEnv("EDGE_ALLOW_INTERNAL", "true");
    expect((await add({ url: "http://peregrine:8201" })).res.status).toBe(201);
  });

  it("edits fields, sets and removes the token, and forgets the probe when the URL changes", async () => {
    const id = (await add({ token: SECRET_TOKEN })).json.machine!.id as string;
    fetchMock.mockResolvedValue(Response.json({ status: "ok" }));
    await PROBE(body("POST", {}) as never, ctx(id));
    expect((await list())[0].lastProbe).toBeTruthy();

    expect((await (await PATCH(body("PATCH", { token: null }) as never, ctx(id))).json()).machine).toMatchObject({ hasToken: false });
    expect((await (await PATCH(body("PATCH", { token: "new-token" }) as never, ctx(id))).json()).machine).toMatchObject({ hasToken: true });
    expect((await list())[0].lastProbe).toBeTruthy(); // not cleared by a token change
    const moved = await (await PATCH(body("PATCH", { url: "http://192.168.1.99:8201" }) as never, ctx(id))).json();
    expect(moved.machine.url).toBe("http://192.168.1.99:8201");
    expect(moved.machine.lastProbe).toBeUndefined();

    expect((await PATCH(body("PATCH", { url: "http://localhost:1" }) as never, ctx(id))).status).toBe(400);
    expect((await PATCH(body("PATCH", { name: "x" }) as never, ctx("00000000-0000-0000-0000-000000000000"))).status).toBe(404);
    expect((await PATCH(body("PATCH", {}) as never, ctx("../x"))).status).toBe(400);
  });

  it("removes a machine", async () => {
    const id = (await add()).json.machine!.id as string;
    expect((await DELETE(body("DELETE", {}) as never, ctx(id))).status).toBe(200);
    expect(await list()).toHaveLength(0);
  });

  describe("probe", () => {
    it("is online: keeps latency, models and the last-seen time, and sends the token only as a Bearer header to that machine", async () => {
      const id = (await add({ token: SECRET_TOKEN })).json.machine!.id as string;
      fetchMock.mockImplementation(async (url: string) => (String(url).endsWith("/health") ? Response.json({ status: "ok" }) : Response.json({ data: [{ id: "qwen3-1.7b" }] })));
      const res = await PROBE(body("POST", {}) as never, ctx(id));
      const { machine } = await res.json();
      expect(machine.lastProbe).toMatchObject({ ok: true, models: ["qwen3-1.7b"] });
      expect(machine.lastSeenAt).toBe(machine.lastProbe.at);
      expect(JSON.stringify(machine)).not.toContain(SECRET_TOKEN);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("http://192.168.1.20:8201/health");
      expect(init.headers.Authorization).toBe(`Bearer ${SECRET_TOKEN}`);
    });

    it("is offline with a reason, not an error, and keeps an earlier last-seen time", async () => {
      const id = (await add()).json.machine!.id as string;
      fetchMock.mockResolvedValueOnce(Response.json({ status: "ok" })).mockResolvedValueOnce(Response.json({ data: [] }));
      const seen = (await (await PROBE(body("POST", {}) as never, ctx(id))).json()).machine.lastSeenAt;
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));
      const res = await PROBE(body("POST", {}) as never, ctx(id));
      expect(res.status).toBe(200);
      const { machine } = await res.json();
      expect(machine.lastProbe).toMatchObject({ ok: false, models: [], error: expect.stringMatching(/Could not connect/) });
      expect(machine.lastSeenAt).toBe(seen);
    });

    it("times out into an offline answer", async () => {
      const id = (await add()).json.machine!.id as string;
      fetchMock.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
      const { machine } = await (await PROBE(body("POST", {}) as never, ctx(id))).json();
      expect(machine.lastProbe.error).toMatch(/No answer within 3 s/);
    });

    it("never connects to an internal address a registered name resolves to", async () => {
      const id = (await add({ url: "http://edge.example.com:8201" })).json.machine!.id as string;
      lookup.dns.mockResolvedValueOnce([{ address: "127.0.0.1" }]);
      const { machine } = await (await PROBE(body("POST", {}) as never, ctx(id))).json();
      expect(machine.lastProbe).toMatchObject({ ok: false, error: expect.stringMatching(/resolves to this server/) });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers 404 for an unknown machine and 400 for a bad id", async () => {
      expect((await PROBE(body("POST", {}) as never, ctx("00000000-0000-0000-0000-000000000000"))).status).toBe(404);
      expect((await PROBE(body("POST", {}) as never, ctx("../x"))).status).toBe(400);
    });
  });
});

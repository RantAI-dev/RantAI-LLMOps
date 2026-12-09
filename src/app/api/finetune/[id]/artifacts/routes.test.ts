// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ denied: null as Response | null, tl: vi.fn() }));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));
vi.mock("@/lib/tasks-server", () => ({ resolveJobExperiment: vi.fn(async () => "exp-1") }));
vi.mock("@/lib/tl-fetch", () => ({ tlFetch: m.tl }));

import { GET as list } from "@/app/api/finetune/[id]/artifacts/route";
import { GET as one } from "@/app/api/finetune/[id]/artifacts/[name]/route";

const ctx = (id: string, name?: string) => ({ params: Promise.resolve(name === undefined ? { id } : { id, name }) });
const req = (path: string) => new NextRequest(`http://x${path}`);

beforeEach(() => {
  m.denied = null;
  m.tl.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/finetune/[id]/artifacts", () => {
  it("401 when signed out", async () => {
    m.denied = Response.json({ error: "no" }, { status: 401 });
    expect((await list(req("/api/finetune/12/artifacts"), ctx("12"))).status).toBe(401);
    expect(m.tl).not.toHaveBeenCalled();
  });

  it("artifact list keeps only wav files", async () => {
    m.tl.mockResolvedValue(
      Response.json({
        artifacts: [
          { filename: "sample_orpheus_after_training.wav" },
          { filename: "adaptor.safetensors" },
          { filename: "sample_orpheus_before_training.wav" },
          { filename: "notes.wav" },
          { filename: "sample_x_after_training.wav", is_directory: true },
          { filename: 7 },
        ],
      })
    );
    const res = await list(req("/api/finetune/12/artifacts"), ctx("12"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      samples: [
        { name: "sample_orpheus_before_training.wav", stage: "before" },
        { name: "sample_orpheus_after_training.wav", stage: "after" },
      ],
    });
    expect(String(m.tl.mock.calls[0]![0])).toContain("/experiment/exp-1/jobs/12/artifacts");
  });

  it("no samples gives an empty list, also when Transformer Lab fails", async () => {
    m.tl.mockResolvedValue(new Response("nope", { status: 500 }));
    expect(await (await list(req("/api/finetune/12/artifacts"), ctx("12"))).json()).toEqual({ samples: [] });
    m.tl.mockRejectedValue(new Error("down"));
    expect(await (await list(req("/api/finetune/12/artifacts"), ctx("12"))).json()).toEqual({ samples: [] });
  });

  it("an illegal job id is 400", async () => {
    expect((await list(req("/api/finetune/..%2Fx/artifacts"), ctx("../x"))).status).toBe(400);
  });
});

describe("GET /api/finetune/[id]/artifacts/[name]", () => {
  it("an illegal artifact name is 400", async () => {
    for (const bad of ["adaptor.safetensors", "sample_a_before_training.wav.json", "sample_A_before_training.wav", "sample_a_during_training.wav", "sample__before_training.wav"]) {
      expect((await one(req("/x"), ctx("12", bad))).status, bad).toBe(400);
    }
    expect(m.tl).not.toHaveBeenCalled();
  });

  it("a path segment with .. is 400", async () => {
    expect((await one(req("/x"), ctx("12", "..%2Fsample_a_before_training.wav"))).status).toBe(400);
    expect((await one(req("/x"), ctx("12", "../sample_a_before_training.wav"))).status).toBe(400);
    expect((await one(req("/x"), ctx("../12", "sample_a_before_training.wav"))).status).toBe(400);
    expect(m.tl).not.toHaveBeenCalled();
  });

  it("the wav is streamed with content-type audio/wav", async () => {
    const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
    m.tl.mockResolvedValue(new Response(bytes, { headers: { "Content-Type": "application/octet-stream", "Content-Length": "7" } }));
    const res = await one(req("/x"), ctx("12", "sample_orpheus_after_training.wav"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(res.headers.get("content-length")).toBe("7");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    const url = String(m.tl.mock.calls[0]![0]);
    expect(url).toContain("/experiment/exp-1/jobs/12/artifact/sample_orpheus_after_training.wav");
    expect(url).toContain("task=view");
  });

  it("404 when the job does not have it", async () => {
    m.tl.mockResolvedValue(new Response("Artifact not found", { status: 404 }));
    expect((await one(req("/x"), ctx("12", "sample_orpheus_after_training.wav"))).status).toBe(404);
  });

  it("401 when signed out", async () => {
    m.denied = Response.json({ error: "no" }, { status: 401 });
    expect((await one(req("/x"), ctx("12", "sample_orpheus_after_training.wav"))).status).toBe(401);
  });
});

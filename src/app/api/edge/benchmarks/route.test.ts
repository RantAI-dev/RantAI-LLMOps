// @vitest-environment node
import { promises as fs } from "node:fs";

import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const tmp = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/edge-bench-${process.pid}-${Date.now()}`;
  process.env.RANTAI_DATA_DIR = dir;
  return dir;
});
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));

import { DELETE, GET, POST } from "@/app/api/edge/benchmarks/route";
import { createMachine } from "@/lib/edge-machine-store";

const BENCH = JSON.stringify({
  model: "/home/pi/models/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
  simd_tier: "neon",
  config: { threads: 4 },
  prefill_tok_s: 120.5,
  decode_tok_s: 9.75,
  prompt_tokens: 512,
  tokens: 128,
  prefill_s: 4.25,
  decode_s: 13.1,
}, null, 2);

const json = (method: string, body: unknown) =>
  new Request("http://x/api/edge/benchmarks", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never;

describe("/api/edge/benchmarks", () => {
  let machineId: string;
  beforeEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
    machineId = (await createMachine({ name: "Pi kantor", url: "http://192.168.1.20:8201", notes: "" })).id;
  });
  afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

  it("keeps a result pasted from another machine, with the machine and the quant taken from the output", async () => {
    const res = await POST(json("POST", { json: `peregrine: using profile x\n${BENCH}\n`, machineId }));
    expect(res.status).toBe(201);
    const { benchmark } = await res.json();
    expect(benchmark).toMatchObject({
      machine: { kind: "edge", machineId, name: "Pi kantor" },
      model: { source: "pasted", file: "Qwen2.5-0.5B-Instruct-Q4_K_M.gguf", quant: "Q4_K_M", label: "Qwen2.5-0.5B-Instruct-Q4_K_M" },
      result: { prefillTokS: 120.5, decodeTokS: 9.75, ttftMsApprox: 4250, peakRamBytes: null, simdTier: "neon", threads: 4, promptTokens: 512, tokens: 128 },
    });
    const list = await (await GET(new Request("http://x") as never)).json();
    expect(list.benchmarks).toHaveLength(1);
  });

  it("lets the person name the model, quant, size and repo", async () => {
    const res = await POST(json("POST", { json: BENCH, machineId, label: "Qwen 0.5B", file: "x.gguf", quant: "q8_0", fileBytes: 500, hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF" }));
    expect((await res.json()).benchmark).toMatchObject({ model: { label: "Qwen 0.5B", file: "x.gguf", quant: "Q8_0", fileBytes: 500, hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF" } });
  });

  it("accepts the result as a JSON object too", async () => {
    expect((await POST(json("POST", { json: JSON.parse(BENCH), machineId }))).status).toBe(201);
  });

  it("answers 422 for output that is not a bench result, 400 for no machine or no file name, 413 for a huge paste", async () => {
    expect((await POST(json("POST", { json: "error: cannot open", machineId }))).status).toBe(422);
    expect((await POST(json("POST", { json: '{"prefill_tok_s":0,"decode_tok_s":3}', machineId }))).status).toBe(422);
    expect((await POST(json("POST", { json: "", machineId }))).status).toBe(400);
    expect((await POST(json("POST", { json: BENCH }))).status).toBe(400);
    expect((await POST(json("POST", { json: BENCH, machineId: "not-there" }))).status).toBe(400);
    expect((await POST(json("POST", { json: BENCH, machineId: "../x" }))).status).toBe(400);
    expect((await POST(json("POST", { json: '{"prefill_tok_s":1,"decode_tok_s":2}', machineId }))).status).toBe(400); // no model path, no file given
    expect((await POST(json("POST", { json: "x".repeat(300_000), machineId }))).status).toBe(413);
    expect((await GET(new Request("http://x") as never).then((r) => r.json())).benchmarks).toHaveLength(0);
  });

  it("deletes one result by id, and refuses a malformed id", async () => {
    const { benchmark } = await (await POST(json("POST", { json: BENCH, machineId }))).json();
    expect((await DELETE(new NextRequest("http://x/api/edge/benchmarks?id=..%2Fx", { method: "DELETE" }))).status).toBe(400);
    const res = await DELETE(new NextRequest(`http://x/api/edge/benchmarks?id=${benchmark.id}`, { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect((await (await GET(new Request("http://x") as never)).json()).benchmarks).toHaveLength(0);
  });
});

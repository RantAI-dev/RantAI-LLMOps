// @vitest-environment node
import { promises as fs } from "node:fs";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const tmp = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/edge-acc-${process.pid}-${Date.now()}`;
  process.env.RANTAI_DATA_DIR = dir;
  return dir;
});
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));

import { DELETE, PUT } from "@/app/api/edge/benchmarks/[id]/accuracy/route";
import { createClassEvalRun, saveClassEvalRun } from "@/lib/classification-eval-store";
import { createPastedBench, readBenchmark } from "@/lib/cpu-bench-store";
import { createEvalRun, saveEvalRun } from "@/lib/eval-run-store";

const QS = ["q1", "q2", "q3", "q4"];

async function classRun(opts: { engine: "peregrine" | "vllm" | "ollama"; accuracy: number; questions?: string[]; status?: "done" | "running" }) {
  const qs = opts.questions ?? QS;
  const run = await createClassEvalRun({ model: "m", engine: opts.engine, systemPrompt: "s", maxTokens: 24, total: qs.length, labels: ["a", "b"] });
  await saveClassEvalRun({
    ...run,
    status: opts.status ?? "done",
    completed: qs.length,
    report: { total: qs.length, accuracy: opts.accuracy, macroF1: 0, macroPrecision: 0, macroRecall: 0, weightedF1: 0, unknownCount: 0, labels: ["a", "b"], perClass: {}, confusion: [] },
    cases: qs.map((instruction) => ({ instruction, expected: "a", actual: "a", predicted: "a", correct: true })),
  });
  return run.id;
}

async function groundingRun(opts: { engine: "peregrine" | "vllm"; refusal: number; questions?: string[] }) {
  const qs = opts.questions ?? QS;
  const run = await createEvalRun({ model: "m", engine: opts.engine, systemPrompt: "s", maxTokens: 100, total: qs.length });
  await saveEvalRun({
    ...run,
    status: "done",
    completed: qs.length,
    report: { total: qs.length, positives: 2, negatives: 2, refusalAccuracy: opts.refusal, hallucinationRate: 0.1, overRefusalRate: 0.1, citationAccuracy: 0.5, byJenjang: {} },
    cases: qs.map((instruction) => ({ instruction, expected: "x", actual: "x", jenjang: null, isNegative: false, modelRefused: false, citationExpected: null, citationOk: false, hallucinated: false, contentOverlap: 0 })),
  });
  return run.id;
}

const put = (id: string, body: unknown) =>
  PUT(new Request("http://x", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });
const del = (id: string) => DELETE(new Request("http://x", { method: "DELETE" }) as never, { params: Promise.resolve({ id }) });

describe("PUT/DELETE /api/edge/benchmarks/[id]/accuracy", () => {
  let benchId: string;
  beforeEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
    benchId = (
      await createPastedBench({
        machine: { kind: "box" },
        model: { label: "m", source: "hf", file: "m-Q4_K_M.gguf", quant: "Q4_K_M", fileBytes: 1 },
        result: { prefillTokS: 1, decodeTokS: 1, ttftMsApprox: null, peakRamBytes: null, simdTier: null, threads: 4, promptTokens: 512, tokens: 128 },
      })
    ).id;
  });
  afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

  it("links a Peregrine classification run to a GPU reference run on the same set, and unlinks it", async () => {
    const cpu = await classRun({ engine: "peregrine", accuracy: 0.8 });
    const ref = await classRun({ engine: "vllm", accuracy: 0.9 });
    const res = await put(benchId, { kind: "classification", cpuRunId: cpu, refRunId: ref });
    expect(res.status).toBe(200);
    const { benchmark } = await res.json();
    expect(benchmark.accuracy).toMatchObject({ kind: "classification", cpuRunId: cpu, refRunId: ref, cpuScore: 0.8, refScore: 0.9, metric: "Accuracy" });
    expect(benchmark.accuracy.dataset).toMatch(/^4 rows/);
    expect((await readBenchmark(benchId))?.accuracy?.cpuScore).toBe(0.8);

    expect((await del(benchId)).status).toBe(200);
    expect((await readBenchmark(benchId))?.accuracy).toBeUndefined();
  });

  it("links grounding runs by the refused-correctly score", async () => {
    const cpu = await groundingRun({ engine: "peregrine", refusal: 0.6 });
    const ref = await groundingRun({ engine: "vllm", refusal: 0.85 });
    const { benchmark } = await (await put(benchId, { kind: "grounding", cpuRunId: cpu, refRunId: ref })).json();
    expect(benchmark.accuracy).toMatchObject({ kind: "grounding", cpuScore: 0.6, refScore: 0.85, metric: "Refused correctly" });
  });

  it("refuses runs on different data (422), a CPU run that was not on Peregrine (422), an unfinished run (409)", async () => {
    const cpu = await classRun({ engine: "peregrine", accuracy: 0.8 });
    const otherData = await classRun({ engine: "vllm", accuracy: 0.9, questions: ["q1", "q2", "q3", "different"] });
    const res = await put(benchId, { kind: "classification", cpuRunId: cpu, refRunId: otherData });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/different data/);

    const ollama = await classRun({ engine: "ollama", accuracy: 0.8 });
    const ref = await classRun({ engine: "vllm", accuracy: 0.9 });
    const notPeregrine = await put(benchId, { kind: "classification", cpuRunId: ollama, refRunId: ref });
    expect(notPeregrine.status).toBe(422);
    expect((await notPeregrine.json()).error).toMatch(/Peregrine/);

    const running = await classRun({ engine: "vllm", accuracy: 0.9, status: "running" });
    expect((await put(benchId, { kind: "classification", cpuRunId: cpu, refRunId: running })).status).toBe(409);
    expect((await readBenchmark(benchId))?.accuracy).toBeUndefined();
  });

  it("refuses the same run twice, a run of the wrong kind, an unknown run or benchmark, and bad input", async () => {
    const cpu = await classRun({ engine: "peregrine", accuracy: 0.8 });
    const ref = await classRun({ engine: "vllm", accuracy: 0.9 });
    expect((await put(benchId, { kind: "classification", cpuRunId: cpu, refRunId: cpu })).status).toBe(400);
    expect((await put(benchId, { kind: "grounding", cpuRunId: cpu, refRunId: ref })).status).toBe(404); // those ids are classification runs
    expect((await put(benchId, { kind: "classification", cpuRunId: cpu, refRunId: "00000000-0000-0000-0000-000000000000" })).status).toBe(404);
    expect((await put("00000000-0000-0000-0000-000000000000", { kind: "classification", cpuRunId: cpu, refRunId: ref })).status).toBe(404);
    expect((await put(benchId, { kind: "other", cpuRunId: cpu, refRunId: ref })).status).toBe(400);
    expect((await put(benchId, { kind: "classification", cpuRunId: "../x", refRunId: ref })).status).toBe(400);
    expect((await put("../x", { kind: "classification", cpuRunId: cpu, refRunId: ref })).status).toBe(400);
    expect((await del("00000000-0000-0000-0000-000000000000")).status).toBe(404);
  });
});

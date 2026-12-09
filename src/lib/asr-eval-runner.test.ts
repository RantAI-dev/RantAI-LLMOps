// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { buildAsrReport } from "@/lib/asr-eval";
import { ASR_CONCURRENCY, createAsrPredict, runAsrEval } from "@/lib/asr-eval-runner";
import { createAsrEvalSetFromZip, readAsrEvalRows, type AsrEvalRow } from "@/lib/asr-eval-set-store";
import { createAsrEvalRun, listAsrEvalRuns, readAsrEvalRun } from "@/lib/asr-eval-store";
import { makeAsrZip } from "@/lib/asr-eval-test-helpers";

vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-asr-run-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const rows = (n = 10): AsrEvalRow[] => Array.from({ length: n }, (_, i) => ({ id: i, audio: `audio/${String(i).padStart(4, "0")}.wav`, text: "halo dunia apa kabar" }));
const start = (total = 10) => createAsrEvalRun({ setId: "s", setName: "S", model: "whisper", language: "id", total });

describe("runAsrEval", () => {
  it("scores every row and writes a done report", async () => {
    const run = await start();
    // even rows perfect; odd rows drop the last word (1 of 4 words wrong)
    await runAsrEval(run, rows(), async (row) => ({ text: row.id % 2 ? "halo dunia apa" : "Halo, dunia apa kabar!", audioSeconds: 2, latencyMs: 400 }));
    const done = (await readAsrEvalRun(run.id))!;
    expect(done.status).toBe("done");
    expect(done.progress).toEqual({ completed: 10, total: 10, errors: 0 });
    expect(done.report).toMatchObject({ rows: 10, scored: 10, errors: 0, empty: 0, refWords: 40, del: 5, sub: 0, ins: 0, meanLatencyMs: 400, rtf: 0.2 });
    expect(done.report!.wer).toBeCloseTo(5 / 40);
    expect(done.cases).toHaveLength(10);
    expect(done.cases![1]).toMatchObject({ id: 1, audio: "audio/0001.wav", gold: "halo dunia apa kabar", pred: "halo dunia apa", del: 1, audioSeconds: 2 });
    expect(done.cases![0]!.wer).toBe(0); // case, punctuation and the "!" do not count
    const listed = (await listAsrEvalRuns()).find((r) => r.id === run.id)!;
    expect(listed.report).toBeDefined();
    expect("cases" in listed).toBe(false);
  });

  it("a failed request is an error, not a wrong answer", async () => {
    const run = await start();
    await runAsrEval(run, rows(), async (row) => {
      if (row.id === 3) throw new Error("engine said 500");
      return { text: "halo dunia apa kabar", audioSeconds: 1, latencyMs: 100 };
    });
    const done = (await readAsrEvalRun(run.id))!;
    expect(done.status).toBe("done");
    expect(done.progress.errors).toBe(1);
    expect(done.errorSample).toBe("engine said 500");
    expect(done.report).toMatchObject({ rows: 10, scored: 9, errors: 1, wer: 0 });
    expect(done.cases![3]).toMatchObject({ error: "engine said 500", pred: "", refWords: 0 });
  });

  it("all requests failing ends in status error", async () => {
    const run = await start(6);
    await runAsrEval(run, rows(6), async () => {
      throw new Error("connection refused");
    });
    const done = (await readAsrEvalRun(run.id))!;
    expect(done.status).toBe("error");
    expect(done.error).toMatch(/No clip could be transcribed: connection refused/);
    expect(done.progress).toMatchObject({ completed: 6, errors: 6 });
    expect(done.report).toBeUndefined();
  });

  it("never runs more than 2 requests at once", async () => {
    expect(ASR_CONCURRENCY).toBe(2);
    let inFlight = 0;
    let peak = 0;
    const run = await start(12);
    await runAsrEval(run, rows(12), async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return { text: "halo dunia apa kabar", audioSeconds: 1, latencyMs: 5 };
    });
    expect(peak).toBe(2);
    expect((await readAsrEvalRun(run.id))!.progress.completed).toBe(12);
  });

  it("counts an empty transcript as scored (all words missed), not as an error", async () => {
    const run = await start(6);
    await runAsrEval(run, rows(6), async (row) => ({ text: row.id === 0 ? "" : "halo dunia apa kabar", audioSeconds: 1, latencyMs: 1 }));
    const done = (await readAsrEvalRun(run.id))!;
    expect(done.report).toMatchObject({ scored: 6, errors: 0, empty: 1, del: 4 });
  });
});

describe("buildAsrReport", () => {
  it("is all zero for no cases", () => {
    expect(buildAsrReport([])).toMatchObject({ rows: 0, scored: 0, wer: 0, rtf: 0, meanLatencyMs: 0 });
  });
});

describe("createAsrPredict", () => {
  it("reads the clip from the set and sends it with the set's language", async () => {
    vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1");
    const set = await createAsrEvalSetFromZip({ name: "predict set", language: "id", zip: makeAsrZip({ n: 6, seconds: 2 }) });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- typed so the test can read the request the runner sent
    const f = vi.fn(async (_u: string, _i: RequestInit) => Response.json({ text: "kalimat nomor 1" }));
    vi.stubGlobal("fetch", f);
    const predict = createAsrPredict({ model: "whisper", setId: set.id, language: set.language });
    const out = await predict((await readAsrEvalRows(set.id))![1]!);
    expect(out).toMatchObject({ text: "kalimat nomor 1", audioSeconds: 2 });
    const form = f.mock.calls[0]![1].body as FormData;
    expect(form.get("language")).toBe("id");
    expect(form.get("model")).toBe("whisper");
    await expect(predict({ id: 9, audio: "audio/0099.wav", text: "x" })).rejects.toThrow(/missing from the test set/);
    // "auto" is not forwarded
    await createAsrPredict({ model: "whisper", setId: set.id, language: "auto" })((await readAsrEvalRows(set.id))![0]!);
    expect((f.mock.calls[1]![1].body as FormData).has("language")).toBe(false);
  });
});

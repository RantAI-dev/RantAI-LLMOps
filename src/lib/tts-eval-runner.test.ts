// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { audioStats, buildTtsReport, failedTtsCase, type TtsCase } from "@/lib/tts-eval";
import { createTtsPredict, runTtsEval, TTS_CONCURRENCY, type TtsAnswer } from "@/lib/tts-eval-runner";
import type { TtsEvalRow } from "@/lib/tts-eval-set-store";
import { createTtsEvalRun, deleteTtsEvalRun, listTtsEvalRuns, rateTtsEvalCase, readTtsEvalAudio, readTtsEvalRun, TtsRatingError } from "@/lib/tts-eval-store";
import { clippedWav, silentWav, sineWav } from "@/lib/tts-eval-test-helpers";

vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-tts-run-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
});

const TEXT = "halo dunia apa kabar"; // 20 characters
const rows = (n = 10): TtsEvalRow[] => Array.from({ length: n }, (_, i) => ({ id: i, text: TEXT }));
const start = (total = 10) => createTtsEvalRun({ setId: "s", setName: "S", model: "mms-tts-ind", judgeModel: "whisper-small-id", language: "id", seed: 0, total });
// 2 s of a healthy tone for 20 characters is 10 characters a second: no flag
const ok = (hyp = TEXT, over: Partial<TtsAnswer> = {}): TtsAnswer => ({ wav: sineWav(2), hyp, synthMs: 400, asrMs: 100, ...over });

describe("runTtsEval", () => {
  it("scores every row through speak then transcribe", async () => {
    const calls: string[] = [];
    const engines = {
      synthesize: vi.fn(async (i: { model: string; input: string; seed?: number }) => {
        calls.push(`speak:${i.model}:${i.seed}`);
        return { wav: sineWav(2), latencyMs: 400, audioSeconds: 2, droppedChars: 0 };
      }),
      transcribe: vi.fn(async (i: { model: string; wav: Uint8Array; language?: string }) => {
        calls.push(`hear:${i.model}:${i.language}`);
        return { text: "Halo, dunia apa kabar!", latencyMs: 100 };
      }),
    };
    const run = await start(6);
    await runTtsEval(run, rows(6), createTtsPredict({ model: "mms-tts-ind", judgeModel: "whisper-small-id", language: "id", seed: 5 }, engines), { warmup: false });
    // the voice, the judge, the seed and the language that were chosen; the judge only ever hears what the voice said
    expect(new Set(calls)).toEqual(new Set(["speak:mms-tts-ind:5", "hear:whisper-small-id:id"]));
    expect(calls[0]).toBe("speak:mms-tts-ind:5");
    expect(engines.transcribe.mock.invocationCallOrder[0]!).toBeGreaterThan(engines.synthesize.mock.invocationCallOrder[0]!);
    expect(engines.synthesize).toHaveBeenCalledTimes(6);
    expect(engines.transcribe).toHaveBeenCalledTimes(6);
    const wavSent = engines.transcribe.mock.calls[0]![0].wav;
    expect(wavSent.byteLength).toBeGreaterThan(44);
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.status).toBe("done");
    expect(done.progress).toEqual({ completed: 6, total: 6, errors: 0 });
    expect(done.report).toMatchObject({ rows: 6, scored: 6, errors: 0, cer: 0, wer: 0, meanSynthMs: 400, medianSynthMs: 400 });
    expect(done.report!.rtf).toBeCloseTo(0.2, 6);
    expect(done.report!.audioSeconds).toBeCloseTo(12, 5);
    expect(done.cases![0]).toMatchObject({ id: 0, text: TEXT, hyp: "Halo, dunia apa kabar!", cer: 0, audioSeconds: 2, synthMs: 400, asrMs: 100, flags: [] });
    // the audio of every sentence is kept for playing
    expect((await readTtsEvalAudio(run.id, 3))!.byteLength).toBeGreaterThan(44);
    expect(await readTtsEvalAudio(run.id, 99)).toBeNull();
    const listed = (await listTtsEvalRuns()).find((r) => r.id === run.id)!;
    expect(listed.report).toBeDefined();
    expect("cases" in listed).toBe(false);
  });

  it("counts characters the judge got wrong", async () => {
    const run = await start(4);
    await runTtsEval(run, rows(4), async (row) => ok(row.id % 2 ? "halo dunia apa" : TEXT), { warmup: false });
    const done = (await readTtsEvalRun(run.id))!;
    // two sentences lose " kabar" (6 of 20 characters)
    expect(done.report!.cer).toBeCloseTo(12 / 80);
    expect(done.report).toMatchObject({ sub: 0, del: 2 });
  });

  it("warm-up is sent once and not scored", async () => {
    const run = await start(6);
    const seen: number[] = [];
    let first = true;
    await runTtsEval(run, rows(6), async (row) => {
      seen.push(row.id);
      const synthMs = first ? 60_000 : 150; // the first request is the slow one: the engine warming up
      first = false;
      return ok(TEXT, { synthMs });
    });
    expect(seen).toHaveLength(7); // 1 warm-up + 6 sentences
    expect(seen[0]).toBe(0);
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.progress).toEqual({ completed: 6, total: 6, errors: 0 });
    expect(done.cases).toHaveLength(6);
    expect(done.report).toMatchObject({ scored: 6, meanSynthMs: 150, medianSynthMs: 150 });
  });

  it("a failed warm-up does not fail the run", async () => {
    const run = await start(4);
    let calls = 0;
    await runTtsEval(run, rows(4), async () => {
      if (calls++ === 0) throw new Error("engine still loading");
      return ok();
    });
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.status).toBe("done");
    expect(done.report).toMatchObject({ scored: 4, errors: 0, cer: 0 });
  });

  it("a failed synthesis is an error, not a wrong answer", async () => {
    const run = await start();
    await runTtsEval(
      run,
      rows(),
      async (row) => {
        if (row.id === 3) throw new Error("engine said 500");
        return ok();
      },
      { warmup: false }
    );
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.status).toBe("done");
    expect(done.progress.errors).toBe(1);
    expect(done.errorSample).toBe("engine said 500");
    expect(done.report).toMatchObject({ rows: 10, scored: 9, errors: 1, cer: 0 });
    expect(done.cases![3]).toMatchObject({ error: "engine said 500", hyp: "", refChars: 0, flags: [] });
    expect(await readTtsEvalAudio(run.id, 3)).toBeNull();
  });

  it("audio that is not a WAV is an error with a clear message", async () => {
    const run = await start(4);
    await runTtsEval(run, rows(4), async (row) => (row.id === 1 ? ok(TEXT, { wav: new Uint8Array([1, 2, 3]) }) : ok()), { warmup: false });
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.cases![1]!.error).toMatch(/not a usable WAV file/);
    expect(done.report).toMatchObject({ scored: 3, errors: 1 });
  });

  it("all requests failing ends in status error", async () => {
    const run = await start(6);
    await runTtsEval(run, rows(6), async () => {
      throw new Error("connection refused");
    });
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.status).toBe("error");
    expect(done.error).toMatch(/No sentence could be spoken and transcribed: connection refused/);
    expect(done.progress).toMatchObject({ completed: 6, errors: 6 });
    expect(done.report).toBeUndefined();
  });

  it("flags silent and clipped audio", async () => {
    const run = await start(4);
    const wavs = [sineWav(2), silentWav(2), clippedWav(2), sineWav(2)];
    await runTtsEval(run, rows(4), async (row) => ok(TEXT, { wav: wavs[row.id]! }), { warmup: false });
    const done = (await readTtsEvalRun(run.id))!;
    expect(done.cases!.map((c) => c.flags)).toEqual([[], ["silent"], ["clipped"], []]);
    expect(done.report!.flagged).toEqual({ silent: 1, clipped: 1, too_short: 0, too_long: 0 });
    expect(done.cases![1]!.rms).toBe(0);
    expect(done.cases![2]!.peak).toBeGreaterThan(0.99);
  });

  it("never runs more than 2 rows at once", async () => {
    expect(TTS_CONCURRENCY).toBe(2);
    let inFlight = 0;
    let peak = 0;
    const run = await start(12);
    await runTtsEval(
      run,
      rows(12),
      async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return ok();
      },
      { warmup: false }
    );
    expect(peak).toBe(2);
    expect((await readTtsEvalRun(run.id))!.progress.completed).toBe(12);
  });

  it("no rows means no warm-up either", async () => {
    const run = await start(0);
    const predict = vi.fn();
    await runTtsEval(run, [], predict);
    expect(predict).not.toHaveBeenCalled();
  });
});

describe("audioStats", () => {
  const tone = (n: number, a = 0.3) => Float32Array.from({ length: n }, (_, i) => a * Math.sin(i / 7));

  it("measures level and length, and flags the extremes", () => {
    const healthy = audioStats(tone(32_000), 16_000, 20);
    expect(healthy).toMatchObject({ audioSeconds: 2, charsPerSecond: 10, flags: [] });
    expect(healthy.rms).toBeGreaterThan(0.1);
    expect(healthy.peak).toBeLessThanOrEqual(0.3);
    expect(audioStats(new Float32Array(16_000), 16_000, 20).flags).toEqual(["silent"]);
    expect(audioStats(new Float32Array(0), 16_000, 20).flags).toEqual(["silent"]);
    // 200 characters in 1 s: the audio is too short for the text; 20 characters in 30 s: too long
    expect(audioStats(tone(16_000), 16_000, 200).flags).toEqual(["too_short"]);
    expect(audioStats(tone(16_000 * 30), 16_000, 20).flags).toEqual(["too_long"]);
  });
});

describe("buildTtsReport", () => {
  const c = (id: number, synthMs: number, extra: Partial<TtsCase> = {}): TtsCase => ({
    ...failedTtsCase({ id, text: "a b" }, ""),
    error: undefined,
    hyp: "a b",
    refWords: 2,
    refChars: 3,
    audioSeconds: 1,
    synthMs,
    ...extra,
  });

  it("is all zero for no cases", () => {
    expect(buildTtsReport([])).toMatchObject({ rows: 0, scored: 0, cer: 0, rtf: 0, meanSynthMs: 0, flagged: { silent: 0, clipped: 0, too_short: 0, too_long: 0 } });
    expect(buildTtsReport([]).mosLite).toBeUndefined();
  });

  it("median, p90 and mean synthesis time over scored sentences only; a rated case moves mosLite", () => {
    const cases = [...Array.from({ length: 10 }, (_, i) => c(i, (i + 1) * 100)), { ...c(10, 99_999), error: "boom" }];
    cases[0] = { ...cases[0]!, rating: 4 };
    cases[1] = { ...cases[1]!, rating: 5 };
    const r = buildTtsReport(cases);
    expect(r).toMatchObject({ rows: 11, scored: 10, errors: 1, medianSynthMs: 550, p90SynthMs: 900, meanSynthMs: 550 });
    expect(r.mosLite).toEqual({ mean: 4.5, n: 2 });
  });
});

describe("rating", () => {
  it("rating outside 1..5 is refused, and a stored rating moves the report", async () => {
    const run = await start(4);
    await runTtsEval(run, rows(4), async () => ok(), { warmup: false });
    const report = await rateTtsEvalCase(run.id, 1, 4);
    expect(report.mosLite).toEqual({ mean: 4, n: 1 });
    expect((await readTtsEvalRun(run.id))!.cases![1]!.rating).toBe(4);
    expect((await rateTtsEvalCase(run.id, 2, 2)).mosLite).toEqual({ mean: 3, n: 2 });
    expect((await rateTtsEvalCase(run.id, 1, null)).mosLite).toEqual({ mean: 2, n: 1 });
    expect((await readTtsEvalRun(run.id))!.cases![1]!.rating).toBeUndefined();
    await expect(rateTtsEvalCase(run.id, 1, 6 as never)).rejects.toMatchObject({ status: 400 });
    await expect(rateTtsEvalCase(run.id, 1, 2.5 as never)).rejects.toBeInstanceOf(TtsRatingError);
    await expect(rateTtsEvalCase(run.id, 99, 3)).rejects.toMatchObject({ status: 404 });
    await expect(rateTtsEvalCase("00000000-0000-0000-0000-000000000000", 0, 3)).rejects.toMatchObject({ status: 404 });
  });

  it("an error case cannot be rated, and neither can a run that has not finished", async () => {
    const run = await start(4);
    await runTtsEval(run, rows(4), async (row) => {
      if (row.id === 2) throw new Error("boom");
      return ok();
    }, { warmup: false });
    await expect(rateTtsEvalCase(run.id, 2, 3)).rejects.toMatchObject({ status: 409 });
    const running = await start(2);
    await expect(rateTtsEvalCase(running.id, 0, 3)).rejects.toMatchObject({ status: 409 });
  });

  it("deleting a run removes its audio", async () => {
    const run = await start(2);
    await runTtsEval(run, rows(2), async () => ok(), { warmup: false });
    expect(await readTtsEvalAudio(run.id, 0)).not.toBeNull();
    await deleteTtsEvalRun(run.id);
    expect(await readTtsEvalRun(run.id)).toBeNull();
    expect(await readTtsEvalAudio(run.id, 0)).toBeNull();
    await expect(deleteTtsEvalRun("../x")).rejects.toThrow(/Invalid id/);
  });
});

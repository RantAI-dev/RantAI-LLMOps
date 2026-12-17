import { describe, expect, it } from "vitest";

import { demoCompareCandidates, demoCompareReply } from "@/lib/demo/compare";
import { demoBenchmarks, demoMachines } from "@/lib/demo/edge";
import { demoCapacity, demoDeployerGet } from "@/lib/demo/deployer";
import { demoDecisionRunFull, demoVlmRunFull } from "@/lib/demo/evals";
import { demoAsrComparison, demoAsrRuns, demoTrainedSpeechModels, demoTtsRuns } from "@/lib/demo/speech";

/** Words that must never reach the public demo: internal bucket and job names, a customer, a real address. */
const FORBIDDEN = /voice-ft-demo|vits_tts_model|demo-tts-01|voice-demo-150|buku-korpus|amal|rantai\.ai|kurikulum|c653fc81|b95ccad0|26f5f0fa|0a7acadf|6dcd6da9|e17c9a20|e2f4b881|56b5f6dc/i;

describe("demo fixtures", () => {
  it("carry the measured speech numbers and nothing that is internal", () => {
    const asr = demoAsrRuns();
    const base = asr.find((r) => r.model === "whisper-small")!;
    const ft = asr.find((r) => r.model === "whisper-small-id")!;
    expect(base.report?.wer).toBeCloseTo(0.1787, 4);
    expect(ft.report?.wer).toBeCloseTo(0.1659, 4);
    const cmp = demoAsrComparison();
    expect(cmp.better + cmp.worse + cmp.same).toBe(cmp.rows);
    expect(cmp.verdict).toBe("better");
    // Text to speech shows the base voice only: one run, no fine-tuned voice anywhere.
    const tts = demoTtsRuns();
    expect(tts).toHaveLength(1);
    expect(tts[0]!.model).toBe("mms-tts-ind");
    expect(tts[0]!.report?.cer).toBeCloseTo(0.0488, 4);
    expect(demoTrainedSpeechModels().map((m) => m.kind)).toEqual(["asr"]);

    const all = JSON.stringify([asr, demoTtsRuns(), demoBenchmarks(), demoMachines(), demoCapacity(), demoDecisionRunFull().report, demoVlmRunFull().report]);
    expect(all).not.toMatch(FORBIDDEN);
  });

  it("report the CPU benchmark table as measured", () => {
    const rows = demoBenchmarks();
    expect(rows).toHaveLength(4);
    const q4 = rows.find((r) => r.model.file.includes("0.5b-instruct-q4_k_m"))!;
    expect(q4.result.prefillTokS).toBe(731.6);
    expect(q4.result.decodeTokS).toBe(180.5);
    expect(rows.every((r) => r.status === "done" && r.machine.kind === "box")).toBe(true);
  });

  it("keep the host capacity consistent with itself", () => {
    const c = demoCapacity();
    expect(c.memory.usedBytes).toBe(c.memory.totalBytes - c.memory.availableBytes);
    expect(c.memory.allocatableBytes).toBe(c.memory.availableBytes - c.memory.reservedBufferBytes);
    expect(c.memory.enginesMemoryBytes + c.memory.otherHostMemoryBytes).toBe(c.memory.usedBytes);
    expect(c.speech?.map((s) => s.id)).toEqual(["asr", "tts"]);
  });

  it("answer every deployer path the screens read, and refuse the rest", () => {
    for (const path of ["/capacity", "/engines/vllm/status", "/engines/sglang/status", "/engines/peregrine/status", "/engines/peregrine/bench/status", "/engines/asr/status", "/engines/tts/status", "/models/trained/speech", "/models/trained/adapters"]) {
      expect(demoDeployerGet(path), path).not.toBeNull();
    }
    expect(demoDeployerGet("/engines/start")).toBeNull();
  });

  it("offer sample Compare models and replies that are plausible and clean", () => {
    const models = demoCompareCandidates();
    expect(models.length).toBeGreaterThanOrEqual(3);
    expect(new Set(models.map((m) => m.key)).size).toBe(models.length);
    const replies = models.map((m) => demoCompareReply(m.model, "x"));
    for (const r of replies) {
      expect(r.metrics.sample).toBe(true);
      expect(r.metrics.ttftMs).toBeGreaterThan(0);
      expect(r.metrics.totalMs).toBeGreaterThan(r.metrics.ttftMs);
    }
    expect(JSON.stringify([models, replies])).not.toMatch(FORBIDDEN);
  });
});

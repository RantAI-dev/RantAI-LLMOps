import { describe, expect, it } from "vitest";

import { demoBenchmarks, demoMachines } from "@/lib/demo/edge";
import { demoCapacity, demoDeployerGet } from "@/lib/demo/deployer";
import { demoDecisionRunFull, demoVlmRunFull } from "@/lib/demo/evals";
import { demoAsrComparison, demoAsrRuns, demoTtsComparison, demoTtsRuns } from "@/lib/demo/speech";

/** Words that must never reach the public demo: internal bucket and job names, a customer, a real address. */
const FORBIDDEN = /buku-korpus|amal|rantai\.ai|kurikulum|c653fc81|b95ccad0|26f5f0fa|0a7acadf|6dcd6da9|e17c9a20|e2f4b881|56b5f6dc/i;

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
    const tts = demoTtsComparison();
    expect(tts.better + tts.worse + tts.same).toBe(100);
    expect(tts.verdict).toBe("worse");
    expect(demoTtsRuns()).toHaveLength(2);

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
});

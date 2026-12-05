import { describe, expect, it } from "vitest";

import {
  estimateGgufBytes,
  exportMinutes,
  formatSize,
  isTagForJob,
  jobShortId,
  paramsFromModelId,
} from "@/modules/finetune/lib/peregrine-serve";

describe("peregrine-serve helpers", () => {
  it("matches export tags to their job by the 8-character id suffix", () => {
    const job = "f7c2ce1d-1234-4abc-9def-0123456789ab";
    expect(jobShortId(job)).toBe("f7c2ce1d");
    expect(isTagForJob("rantai-e2e-ok-muf17k0e-f7c2ce1d", job)).toBe(true);
    expect(isTagForJob("rantai-other-a1b2c3d4", job)).toBe(false);
    expect(isTagForJob("qwen3-1.7b", job)).toBe(false);
    expect(isTagForJob(null, job)).toBe(false);
  });

  it("reads the parameter count from a model id", () => {
    expect(paramsFromModelId("unsloth/Qwen2.5-0.5B-Instruct")).toBe(0.5);
    expect(paramsFromModelId("unsloth/Qwen3-1.7B")).toBe(1.7);
    expect(paramsFromModelId("meta-llama/Llama-3.1-8B-Instruct")).toBe(8);
    expect(paramsFromModelId("HuggingFaceTB/SmolLM2-360M-Instruct")).toBeCloseTo(0.36);
    expect(paramsFromModelId("some/model")).toBeNull();
    expect(paramsFromModelId(undefined)).toBeNull();
  });

  it("estimates the file size and the export time", () => {
    expect(estimateGgufBytes("unsloth/Qwen2.5-0.5B-Instruct", "q4_k_m")).toBe(300_000_000);
    expect(estimateGgufBytes("some/model", "q4_k_m")).toBeNull();
    expect(formatSize(300_000_000)).toBe("~300 MB");
    expect(formatSize(1_070_000_000)).toBe("~1.1 GB");
    expect(exportMinutes("unsloth/Qwen2.5-0.5B-Instruct")).toBe("about 1–2 minutes");
    expect(exportMinutes("unsloth/Qwen3-4B")).toBe("about 3–8 minutes");
    expect(exportMinutes("x/Llama-3.1-8B")).toBe("10 minutes or more");
    expect(exportMinutes("some/model")).toBeNull();
  });
});

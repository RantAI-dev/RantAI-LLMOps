import { describe, expect, it } from "vitest";

import { parseAsrReport } from "@/modules/finetune/lib/parse-asr";

const OUT = [
  "noise",
  "ASR eval before: WER 0.412 CER 0.150 (100 rows, 21 s)",
  "step 5 loss 1.2",
  "ASR eval after: WER 0.298 CER 0.101 (100 rows, 20 s)",
  "ASR eval summary: WER 0.412 -> 0.298, CER 0.150 -> 0.101",
].join("\n");

describe("parseAsrReport", () => {
  it("reads WER, CER and the row count before and after", () => {
    expect(parseAsrReport(OUT)).toEqual({
      before: { wer: 0.412, cer: 0.15, rows: 100 },
      after: { wer: 0.298, cer: 0.101, rows: 100 },
    });
  });

  it("returns null until both lines are present", () => {
    expect(parseAsrReport("ASR eval before: WER 0.4 CER 0.1 (10 rows, 2 s)")).toBeNull();
    expect(parseAsrReport("")).toBeNull();
  });

  it("uses the last line of each kind and finds lines after a carriage return", () => {
    const out = "ASR eval before: WER 0.9 CER 0.5 (5 rows, 1 s)\rASR eval before: WER 0.4 CER 0.2 (5 rows, 1 s)\nASR eval after: WER 0.3 CER 0.1";
    expect(parseAsrReport(out)).toEqual({ before: { wer: 0.4, cer: 0.2, rows: 5 }, after: { wer: 0.3, cer: 0.1 } });
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  audioRelpathProblem,
  speechDatasetProblem,
  validateSpeechJsonl,
  validateSpeechRow,
  validSpeechLines,
} from "@/lib/speech-schema";

// trainers/whisper-asr-train/test_speech_schema.py reads the SAME file. A row one validator accepts and the other
// rejects would let an upload pass and then fail minutes into a GPU job. Convention: an audio path containing
// "missing" is not in the dataset.
const FIXTURE = join(process.cwd(), "trainers", "whisper-asr-train", "fixtures", "speech_cases.jsonl");
const cases = readFileSync(FIXTURE, "utf-8")
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as unknown);
const exists = (p: string) => !p.includes("missing");

describe("speech schema: shared fixture with the Python validator", () => {
  it("has both valid and invalid cases", () => {
    expect(cases.length).toBeGreaterThan(35);
  });

  it("accepts every valid case in speech_cases.jsonl", () => {
    for (const c of cases) {
      const o = c as { _expect?: string; _why?: string };
      if (o?._expect !== "valid") continue;
      expect(validateSpeechRow(c, { audioExists: exists }), o._why).toEqual({ ok: true, why: "" });
    }
  });

  it("rejects every invalid case with its reason", () => {
    let n = 0;
    for (const c of cases) {
      const o = (typeof c === "object" && c !== null && !Array.isArray(c) ? c : {}) as { _expect?: string; _why?: string; _error?: string };
      if ((o._expect ?? "invalid") !== "invalid") continue;
      n++;
      const r = validateSpeechRow(c, { audioExists: exists });
      expect(r.ok, o._why).toBe(false);
      if (o._error) expect(r.why, o._why).toContain(o._error);
    }
    expect(n).toBeGreaterThan(20);
  });
});

describe("audioRelpathProblem", () => {
  it("refuses an audio path with ..", () => {
    expect(audioRelpathProblem("audio/../x.wav")).toContain("..");
    expect(audioRelpathProblem("audio/a/../../x.wav")).toContain("..");
    expect(audioRelpathProblem("./audio/ok.wav")).toBeNull();
  });

  it("after normalisation only .wav is accepted", () => {
    expect(audioRelpathProblem("audio/a.mp3", true)).toContain(".wav");
    expect(audioRelpathProblem("audio/a.wav", true)).toBeNull();
  });
});

const rows = (n: number, bad = 0) =>
  Array.from({ length: n }, (_, i) => JSON.stringify(i < bad ? { audio: "audio/x.wav" } : { audio: `audio/${i}.wav`, text: `kalimat ${i}` })).join("\n");

describe("speech dataset checks", () => {
  it("blocks a file with more than 2 % invalid rows", () => {
    const over = validateSpeechJsonl(rows(100, 3));
    expect(over.invalid).toBe(3);
    expect(speechDatasetProblem(over)).toContain("3 of 100");
    const within = validateSpeechJsonl(rows(100, 2));
    expect(speechDatasetProblem(within)).toBeNull();
  });

  it("needs a minimum number of valid rows", () => {
    expect(speechDatasetProblem(validateSpeechJsonl(rows(10)))).toContain("at least 20");
    expect(speechDatasetProblem(validateSpeechJsonl(rows(10)), "eval file", 5)).toBeNull();
    expect(speechDatasetProblem(validateSpeechJsonl(""))).toContain("empty");
  });

  it("reports the real line number and what is missing", () => {
    const text = `${rows(2)}\nnot json\n${JSON.stringify({ audio: "audio/missing.wav", text: "x" })}`;
    const r = validateSpeechJsonl(text, { audioExists: exists });
    expect(r.problems).toEqual([
      { line: 3, why: "not valid JSON" },
      { line: 4, why: expect.stringContaining("is not in the dataset") },
    ]);
    expect(r.missing).toEqual(["audio/missing.wav"]);
  });

  it("validSpeechLines keeps only the valid rows exactly as written", () => {
    const good = '{"audio":"audio/1.wav","text":"a"}';
    expect(validSpeechLines(`${good}\nnope\n{"audio":"audio/2.wav"}\n`)).toBe(good);
  });
});

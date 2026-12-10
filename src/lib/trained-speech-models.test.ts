import { describe, expect, it } from "vitest";

import { parseTrainedSpeechModels } from "@/lib/trained-speech-models";

describe("parseTrainedSpeechModels", () => {
  it("parses kind, base and path lines", () => {
    const out = parseTrainedSpeechModels(
      [
        "asr|openai/whisper-small|/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/42/models/whisper_asr_model",
        "tts|unsloth/orpheus-3b-0.1-ft|/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/7/models/tts_model",
      ].join("\n")
    );
    expect(out).toEqual([
      { jobId: "42", kind: "asr", base: "openai/whisper-small", path: "/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/42/models/whisper_asr_model" },
      { jobId: "7", kind: "tts", base: "unsloth/orpheus-3b-0.1-ft", path: "/root/.transformerlab/orgs/team-1/workspace/experiments/rantai-ft/jobs/7/models/tts_model" },
    ]);
  });

  it("rewrites the backend's home to the container's mount and drops duplicates", () => {
    const p = "/home/tlab/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/9/models/m";
    expect(parseTrainedSpeechModels(`asr|a/b|${p}\nasr|a/b|${p}`)).toEqual([
      { jobId: "9", kind: "asr", base: "a/b", path: "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/9/models/m" },
    ]);
  });

  it("drops unknown kinds, blank lines, empty kinds and paths that are not a job's model", () => {
    expect(
      parseTrainedSpeechModels(
        ["", "vision|a/b|/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/1/models/m", "|a/b|/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/1/models/m", "asr|a/b|/etc/passwd", "garbage"].join("\n")
      )
    ).toEqual([]);
  });
});

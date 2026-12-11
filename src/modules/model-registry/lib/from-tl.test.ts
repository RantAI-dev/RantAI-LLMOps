import { describe, expect, it } from "vitest";

import type { SpeechModelRow } from "@/lib/speech-models";
import { isSpeechRegistryId, paramSizeFromName, speechToRegistryModel, tlToRegistryModel } from "@/modules/model-registry/lib/from-tl";

describe("paramSizeFromName", () => {
  it("reads the parameter size from clean HF model names", () => {
    expect(paramSizeFromName("hf.co/prithivMLmods/Qwen2.5-Coder-1.5B-GGUF:Q4_K_M")).toBe("1.5B");
    expect(paramSizeFromName("hf.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF:Q4_K_M")).toBe("3B");
    expect(paramSizeFromName("hf.co/bartowski/Llama-3.2-1B-Instruct-GGUF:Q4_K_M")).toBe("1B");
    expect(paramSizeFromName("qwen2.5:0.5b")).toBe("0.5B");
  });

  it("returns '—' rather than guessing from an ambiguous fine-tune slug", () => {
    // "qwen3-1-7b" could be 1.7B, "llama-3-8b" is 8B not 3.8B — unrecoverable.
    expect(paramSizeFromName("nqr-qwen3-1-7b-claude-fable-bf122f19:latest")).toBe("—");
    expect(paramSizeFromName("nqr-llama-3-8b-sql-abcd1234:latest")).toBe("—");
    expect(paramSizeFromName("nqr-real-adaptor-b315392e:latest")).toBe("—");
  });

  it("returns '—' when no size token is present", () => {
    expect(paramSizeFromName("some-model-name")).toBe("—");
  });
});

describe("tlToRegistryModel task", () => {
  const base = { id: "m", name: "m", architecture: "X", sizeMb: 1, isGguf: false, downloaded: true };
  it("marks a vision model Vision-Language and anything else Chat", () => {
    expect(tlToRegistryModel({ ...base, vision: true }, "2026-11-06").task).toBe("Vision-Language");
    expect(tlToRegistryModel({ ...base, vision: false }, "2026-11-06").task).toBe("Chat");
    expect(tlToRegistryModel(base, "2026-11-06").task).toBe("Chat");
  });
});

describe("tlToRegistryModel speech tasks", () => {
  const base = { id: "m", name: "m", architecture: "X", sizeMb: 1, isGguf: false, downloaded: true };
  it("a Whisper model is Speech Recognition", () => {
    expect(tlToRegistryModel({ ...base, id: "openai/whisper-small", name: "whisper-small", architecture: "WhisperForConditionalGeneration" }, "2026-12-09").task).toBe("Speech Recognition");
    expect(tlToRegistryModel({ ...base, speech: "asr" }, "2026-12-09").task).toBe("Speech Recognition");
  });
  it("an Orpheus model is Text-to-Speech", () => {
    expect(tlToRegistryModel({ ...base, id: "unsloth/orpheus-3b-0.1-ft", name: "orpheus-3b-0.1-ft", architecture: "LlamaForCausalLM" }, "2026-12-09").task).toBe("Text-to-Speech");
    expect(tlToRegistryModel({ ...base, speech: "tts" }, "2026-12-09").task).toBe("Text-to-Speech");
  });
  it("speech wins over vision, and a plain chat model stays Chat", () => {
    expect(tlToRegistryModel({ ...base, speech: "asr", vision: true }, "2026-12-09").task).toBe("Speech Recognition");
    expect(tlToRegistryModel({ ...base, name: "qwen2.5-3b", architecture: "Qwen2ForCausalLM" }, "2026-12-09").task).toBe("Chat");
  });
});

describe("speechToRegistryModel", () => {
  const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/57e9b57e-6437/models/m";
  const ft: SpeechModelRow = {
    source: "finetune",
    jobId: "57e9b57e-6437",
    name: "whisper-id-fleurs-1000",
    status: "COMPLETE",
    base: "openai/whisper-small",
    kind: "asr",
    path: PATH,
    language: "id",
    werBefore: 0.1724,
    werAfter: 0.1487,
    dtype: "bfloat16",
    weightsBytes: 483525680,
    served: true,
  };
  const now = "2026-12-10T00:00:00Z";

  it("a fine-tuned whisper becomes Speech Recognition", () => {
    const m = speechToRegistryModel(ft, now);
    expect(m).toMatchObject({
      id: "speech-ft-57e9b57e-6437",
      modelName: "whisper-id-fleurs-1000",
      task: "Speech Recognition",
      libraryName: "transformers",
      modelFormat: "Safetensors",
      localPath: PATH,
      totalModelSize: "461 MB",
      supportsChatTemplate: false,
      supportsStreaming: false,
      repoId: "openai/whisper-small",
      language: ["Indonesian"],
    });
    expect(m.tags).toEqual(["speech", "fine-tuned", "bfloat16"]);
    expect(m.deployment).toMatchObject({ servingEngine: "vLLM", status: "Running" });
    expect(speechToRegistryModel({ ...ft, served: false }, now).deployment.status).toBe("Not Deployed");
  });

  it("the served HF whisper is Running", () => {
    const m = speechToRegistryModel({ ...ft, source: "hf", jobId: null, name: "openai/whisper-small", path: null, weightsBytes: null, dtype: null, language: null }, now);
    expect(m).toMatchObject({ id: "speech-hf-openai--whisper-small", modelName: "openai/whisper-small", task: "Speech Recognition", author: "Hugging Face", totalModelSize: "—", language: ["—"] });
    expect(m.deployment.status).toBe("Running");
    expect(m.tags).toEqual(["speech"]);
  });

  it("a tts marker becomes Text-to-Speech", () => {
    const m = speechToRegistryModel({ ...ft, kind: "tts", served: false }, now);
    expect(m.task).toBe("Text-to-Speech");
    expect(m.deployment).toMatchObject({ servingEngine: "Custom", status: "Not Deployed" });
  });

  it("a tts fine-tune is Text-to-Speech and read-only", () => {
    const m = speechToRegistryModel({ ...ft, kind: "tts", base: "facebook/mms-tts-ind", werBefore: null, werAfter: null, served: true }, now);
    expect(m).toMatchObject({ task: "Text-to-Speech", repoId: "facebook/mms-tts-ind", vllmCompatible: "No", transformersCompatible: "Yes", libraryName: "transformers" });
    expect(m.deployment).toMatchObject({ servingEngine: "Custom", status: "Running" });
    expect(m.auditLogs[0]!.notes).toBe("Fine-tune job 57e9b57e-6437.");
    expect(isSpeechRegistryId(m.id)).toBe(true);
    const hf = speechToRegistryModel({ ...ft, kind: "tts", source: "hf", jobId: null, name: "facebook/mms-tts-ind", base: "facebook/mms-tts-ind", path: null, weightsBytes: null, dtype: null, language: null }, now);
    expect(hf.auditLogs[0]!.notes).toBe("Hugging Face model served by rantai-tts.");
  });

  it("speech ids carry no slash or colon", () => {
    for (const row of [ft, { ...ft, source: "hf" as const, jobId: null, base: "Systran/faster-whisper:small" }]) {
      const id = speechToRegistryModel(row, now).id;
      expect(id).not.toMatch(/[/:]/);
      expect(isSpeechRegistryId(id)).toBe(true);
    }
    expect(isSpeechRegistryId("qwen2.5:0.5b")).toBe(false);
    expect(isSpeechRegistryId("openai/whisper-small")).toBe(false);
  });
});

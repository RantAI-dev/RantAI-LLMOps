import { describe, expect, it } from "vitest";

import { paramSizeFromName, tlToRegistryModel } from "@/modules/model-registry/lib/from-tl";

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

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ENGINE,
  ENGINE_IDS,
  ENGINES,
  LORA_ENGINES,
  METRICS_ENGINES,
  isEngineId,
  isLoraEngine,
  quotedIds,
} from "@/lib/engine-catalog";

describe("engine catalog", () => {
  it("keys every descriptor by its own id, default first", () => {
    for (const id of ENGINE_IDS) expect(ENGINES[id].id).toBe(id);
    expect(ENGINE_IDS[0]).toBe(DEFAULT_ENGINE);
  });

  it("makes every engine but the default opt-in via its URL var", () => {
    expect(ENGINES[DEFAULT_ENGINE].optIn).toBe(false);
    for (const id of ENGINE_IDS.filter((e) => e !== DEFAULT_ENGINE)) {
      expect(ENGINES[id].optIn).toBe(true);
      expect(ENGINES[id].urlVar).toMatch(/_BASE_URL$/);
    }
  });

  it("derives the LoRA and metrics engine lists from capabilities", () => {
    expect(LORA_ENGINES).toEqual(["vllm", "sglang"]);
    expect(METRICS_ENGINES).toEqual(["vllm", "sglang", "peregrine"]);
    for (const id of LORA_ENGINES) expect(ENGINES[id].launchAdapters).toBeTruthy();
  });

  it("guards model names for the engines that answer unknown names silently", () => {
    expect(ENGINE_IDS.filter((id) => ENGINES[id].naming !== "passthrough")).toEqual(["sglang", "peregrine"]);
    expect(ENGINES.peregrine.naming).toBe("served-only");
  });

  it("describes Peregrine as a keyless CPU GGUF engine without LoRA", () => {
    expect(ENGINES.peregrine).toMatchObject({
      urlVar: "PEREGRINE_BASE_URL",
      keyVar: null,
      optIn: true,
      models: "openai",
      capabilities: { lora: false, reportsVision: true, gguf: true, metrics: true },
    });
    expect(isLoraEngine("peregrine")).toBe(false);
    expect(ENGINES.peregrine.chatExtras).toEqual({ chat_template_kwargs: { enable_thinking: false } });
  });

  it("recognizes engine ids and LoRA engines", () => {
    expect(isEngineId("vllm")).toBe(true);
    expect(isEngineId("nope")).toBe(false);
    expect(isEngineId(undefined)).toBe(false);
    expect(isLoraEngine("sglang")).toBe(true);
    expect(isLoraEngine("ollama")).toBe(false);
  });

  it("quotes id lists for error messages", () => {
    expect(quotedIds(["vllm", "sglang"])).toBe('"vllm" or "sglang"');
    expect(quotedIds(["a", "b", "c"])).toBe('"a", "b" or "c"');
    expect(quotedIds(["a"])).toBe('"a"');
  });
});

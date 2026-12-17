import { describe, expect, it } from "vitest";

import { buildCompareCandidates } from "@/lib/compare-candidates";
import type { EngineInfo } from "@/lib/inference-engines";

const model = (id: string) => ({ id, name: id, isGguf: false });
function engine(id: EngineInfo["id"], label: string, models: string[], over: Partial<EngineInfo> = {}): EngineInfo {
  return { id, label, v1BaseUrl: `http://${id}/v1`, configured: true, available: true, loaded: null, baseModel: null, models: models.map(model), ...over };
}

describe("buildCompareCandidates", () => {
  it("skips engines that are not configured or not reachable", () => {
    const out = buildCompareCandidates(
      [
        engine("vllm", "vLLM", ["base"], { configured: false }),
        engine("sglang", "SGLang", ["x"], { available: false }),
        engine("peregrine", "Peregrine", ["p1"]),
      ],
      [],
    );
    expect(out.map((c) => c.key)).toEqual(["peregrine::p1"]);
  });

  it("lists every model a vLLM engine serves", () => {
    const out = buildCompareCandidates([engine("vllm", "vLLM", ["base", "ask", "learn"])], []);
    expect(out.map((c) => c.model)).toEqual(["base", "ask", "learn"]);
    expect(out[0]).toMatchObject({ engine: "vllm", engineLabel: "vLLM", label: "base", key: "vllm::base" });
  });

  it("lists only the Ollama models that are in memory, not every pulled one", () => {
    const ollama = engine("ollama", "Ollama", ["a:latest", "b:7b", "c:3b"]);
    const out = buildCompareCandidates([ollama], ["b:7b"]);
    expect(out.map((c) => c.model)).toEqual(["b:7b"]);
  });

  it("leaves out embedding-only models and dedupes :latest", () => {
    const ollama = engine("ollama", "Ollama", []);
    const out = buildCompareCandidates([ollama], ["bge-m3:latest", "qwen:latest", "qwen", "llama3:8b"], ["bge-m3"]);
    expect(out.map((c) => c.model)).toEqual(["qwen:latest", "llama3:8b"]);
  });

  it("keeps keys unique and the engine-then-model order", () => {
    const out = buildCompareCandidates(
      [engine("vllm", "vLLM", ["base", "ask"]), engine("ollama", "Ollama", []), engine("peregrine", "Peregrine", ["p"])],
      ["m1", "m2"],
    );
    expect(out.map((c) => c.key)).toEqual(["vllm::base", "vllm::ask", "ollama::m1", "ollama::m2", "peregrine::p"]);
    expect(new Set(out.map((c) => c.key)).size).toBe(out.length);
  });
});

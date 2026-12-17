import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => null) }));
const listEngines = vi.fn();
vi.mock("@/lib/inference-engines", () => ({ listEngines: () => listEngines() }));
const listLoadedOllamaModels = vi.fn();
const listOllamaModels = vi.fn();
vi.mock("@/lib/ollama", () => ({
  listLoadedOllamaModels: () => listLoadedOllamaModels(),
  listOllamaModels: () => listOllamaModels(),
}));

import { GET } from "@/app/api/playground/compare-models/route";

const model = (id: string) => ({ id, name: id, isGguf: false });
const base = { v1BaseUrl: "", configured: true, available: true, loaded: null, baseModel: null };

beforeEach(() => {
  listEngines.mockReset();
  listLoadedOllamaModels.mockReset();
  listOllamaModels.mockReset();
});

describe("GET /api/playground/compare-models", () => {
  it("lists vLLM's models and only the Ollama models that are in memory", async () => {
    listEngines.mockResolvedValue([
      { ...base, id: "vllm", label: "vLLM", models: [model("base"), model("ask")] },
      { ...base, id: "ollama", label: "Ollama", models: [model("qwen:3b"), model("llama3:8b"), model("bge-m3")] },
    ]);
    listLoadedOllamaModels.mockResolvedValue([{ name: "qwen:3b" }, { name: "bge-m3" }]);
    listOllamaModels.mockResolvedValue([
      { id: "qwen:3b", name: "qwen:3b", sizeMb: 1, capabilities: ["completion"] },
      { id: "llama3:8b", name: "llama3:8b", sizeMb: 1, capabilities: ["completion"] },
      { id: "bge-m3", name: "bge-m3", sizeMb: 1, capabilities: ["embedding"] },
    ]);
    const res = await GET(new NextRequest("http://localhost/api/playground/compare-models"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { models: Array<{ key: string }>; sample?: boolean };
    expect(data.sample).toBeUndefined();
    expect(data.models.map((m) => m.key)).toEqual(["vllm::base", "vllm::ask", "ollama::qwen:3b"]);
  });

  it("does not ask Ollama anything when it is down", async () => {
    listEngines.mockResolvedValue([{ ...base, id: "ollama", label: "Ollama", available: false, models: [] }]);
    const res = await GET(new NextRequest("http://localhost/api/playground/compare-models"));
    expect(((await res.json()) as { models: unknown[] }).models).toEqual([]);
    expect(listLoadedOllamaModels).not.toHaveBeenCalled();
  });
});

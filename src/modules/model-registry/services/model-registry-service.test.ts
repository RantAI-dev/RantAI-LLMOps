import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchModels } from "@/modules/model-registry/services/model-registry-service";

const catalog = { servable: [{ id: "qwen2.5:0.5b", name: "qwen2.5:0.5b", architecture: "Qwen2ForCausalLM", sizeMb: 400, isGguf: true, downloaded: true }] };
const PATH = "/root/.transformerlab/orgs/t/workspace/experiments/rantai-ft/jobs/42/models/m";
const speech = {
  models: [
    { source: "finetune", jobId: "42", name: "whisper-id", status: "COMPLETE", base: "openai/whisper-small", kind: "asr", path: PATH, language: "id", werBefore: 0.17, werAfter: 0.15, dtype: "bfloat16", weightsBytes: 100, served: true },
    { source: "finetune", jobId: "43", name: "no model", status: "COMPLETE", base: "openai/whisper-small", kind: "asr", path: null, language: null, werBefore: null, werAfter: null, dtype: null, weightsBytes: null, served: false },
    { source: "hf", jobId: null, name: "openai/whisper-tiny", status: "READY", base: "openai/whisper-tiny", kind: "asr", path: null, language: null, werBefore: null, werAfter: null, dtype: null, weightsBytes: null, served: true },
  ],
};

describe("fetchModels", () => {
  let speechReply: () => Response | Promise<Response>;
  beforeEach(() => {
    speechReply = () => Response.json(speech);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("/api/serve/speech/models") ? speechReply() : Response.json(catalog)))
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lists the Ollama models and the speech models, leaving out a fine-tune that saved nothing", async () => {
    const models = await fetchModels();
    expect(models.map((m) => [m.id, m.task])).toEqual([
      ["qwen2.5:0.5b", "Chat"],
      ["speech-ft-42", "Speech Recognition"],
      ["speech-hf-openai--whisper-tiny", "Speech Recognition"],
    ]);
  });

  it("registry still loads when the speech route fails", async () => {
    speechReply = () => Response.json({ error: "x" }, { status: 502 });
    expect((await fetchModels()).map((m) => m.id)).toEqual(["qwen2.5:0.5b"]);
    speechReply = () => Promise.reject(new Error("network"));
    expect((await fetchModels()).map((m) => m.id)).toEqual(["qwen2.5:0.5b"]);
    speechReply = () => new Response("not json", { status: 200 });
    expect((await fetchModels()).map((m) => m.id)).toEqual(["qwen2.5:0.5b"]);
  });

  it("still fails when the catalog does", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.startsWith("/api/serve/speech/models") ? Response.json(speech) : new Response("", { status: 500 }))));
    await expect(fetchModels()).rejects.toThrow(/catalog 500/);
  });
  it("namespaces downloaded artifacts as read-only TL rows without exposing local paths", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/serve/speech/models") ? Response.json({ models: [] }) : Response.json({ ...catalog, downloaded: [{ id: "Org/Model", name: "Model", architecture: "LlamaForCausalLM", sizeMb: 1, isGguf: false, downloaded: true, localPath: "/root/private/model" }] })));
    const models = await fetchModels(); const model = models.find(m => m.id === "tl:Org/Model")!;
    expect(model.localPath).toBeNull(); expect(model.deploymentReadiness).toBe("Need Review"); expect(model.compatibilityStatus).toBe("Need Review");
  });
});

import { describe, expect, it, vi } from "vitest";

const tlFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tl-fetch", () => ({ tlFetch }));

import {
  fetchDownloaded,
  loaderForArchitecture,
  recommendedWithStatus,
  RECOMMENDED,
  type CatalogModel,
} from "@/lib/models-catalog";

describe("loaderForArchitecture", () => {
  it("routes GGUF models to the llama.cpp loader", () => {
    expect(loaderForArchitecture("GGUF")).toEqual({ engine: "llama_cpp_server", isGguf: true });
    // case-insensitive
    expect(loaderForArchitecture("gguf").isGguf).toBe(true);
  });

  it("routes safetensors architectures to fastchat", () => {
    expect(loaderForArchitecture("LlamaForCausalLM")).toEqual({
      engine: "fastchat_server",
      isGguf: false,
    });
    expect(loaderForArchitecture("Qwen2ForCausalLM").isGguf).toBe(false);
    expect(loaderForArchitecture("").engine).toBe("fastchat_server");
  });
});

describe("recommendedWithStatus", () => {
  const rec = RECOMMENDED[0];

  it("flags a recommended model as downloaded when its repo is present locally", () => {
    const downloaded: CatalogModel[] = [
      {
        id: "local-id",
        name: "x",
        architecture: "GGUF",
        sizeMb: 100,
        isGguf: true,
        downloaded: true,
        hfRepo: rec.hfRepo,
      },
    ];
    const out = recommendedWithStatus(downloaded);
    expect(out.find((m) => m.id === rec.id)?.downloaded).toBe(true);
  });

  it("leaves recommended models not-downloaded when absent", () => {
    const out = recommendedWithStatus([]);
    expect(out.every((m) => m.downloaded === false)).toBe(true);
    expect(out).toHaveLength(RECOMMENDED.length);
  });
});

describe("fetchDownloaded speech", () => {
  it("speech is read from the architecture", async () => {
    const row = (model_id: string, architecture: string, name = model_id) => ({ model_id, local_path: `/m/${model_id}`, json_data: { architecture, name } });
    tlFetch.mockResolvedValue(
      Response.json([
        row("whisper-small", "WhisperForConditionalGeneration"),
        row("orpheus", "LlamaForCausalLM", "orpheus-3b-0.1-ft"),
        row("qwen", "Qwen2ForCausalLM", "qwen2.5-3b"),
      ])
    );
    const list = await fetchDownloaded();
    expect(list.map((m) => [m.id, m.speech])).toEqual([
      ["whisper-small", "asr"],
      ["orpheus", "tts"],
      ["qwen", undefined],
    ]);
  });
});

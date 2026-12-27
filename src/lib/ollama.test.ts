// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearOllamaShowCache, listLoadedOllamaModels, ollamaModelNumCtx, parseNumCtx } from "@/lib/ollama";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearOllamaShowCache();
});

describe("listLoadedOllamaModels", () => {
  it("reads context_length from /api/ps, null when Ollama does not say", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          models: [
            { name: "a:latest", size: 10, size_vram: 5, context_length: 8192 },
            { name: "b", context_length: "junk" },
            { name: "c" },
          ],
        }),
      ),
    );
    const loaded = await listLoadedOllamaModels();
    expect(loaded.map((m) => [m.name, m.contextLength])).toEqual([
      ["a:latest", 8192],
      ["b", null],
      ["c", null],
    ]);
  });
});

describe("ollamaModelNumCtx (/api/show)", () => {
  const show = (body: unknown, ok = true) => vi.fn(async () => (ok ? Response.json(body) : new Response("x", { status: 500 })));

  it("parses num_ctx from the Modelfile parameters, and ignores the trained maximum in model_info", async () => {
    const f = show({
      parameters: 'stop                           "<|im_end|>"\nnum_ctx                        16384\ntemperature  0.7',
      model_info: { "qwen2.context_length": 131072 },
    });
    vi.stubGlobal("fetch", f);
    expect(await ollamaModelNumCtx("a:latest")).toBe(16384);
    const sent = f.mock.calls[0] as unknown as [string, { body: string }];
    expect(sent[0]).toMatch(/\/api\/show$/);
    expect(JSON.parse(sent[1].body)).toEqual({ model: "a:latest" });
  });

  it("is null when the Modelfile sets no num_ctx (only the trained maximum is known)", async () => {
    vi.stubGlobal("fetch", show({ parameters: 'stop "x"', model_info: { "llama.context_length": 131072 } }));
    expect(await ollamaModelNumCtx("b")).toBeNull();
    expect(parseNumCtx(undefined)).toBeNull();
    expect(parseNumCtx("num_ctx  abc")).toBeNull();
    expect(parseNumCtx("num_ctx 0")).toBeNull();
  });

  it("asks once per model while the answer is fresh, and again after it expires", async () => {
    vi.useFakeTimers();
    const f = show({ parameters: "num_ctx 8192" });
    vi.stubGlobal("fetch", f);
    expect(await ollamaModelNumCtx("c")).toBe(8192);
    expect(await ollamaModelNumCtx("c")).toBe(8192);
    expect(f).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(11 * 60_000);
    await ollamaModelNumCtx("c");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("gives null on an error status or a network failure, and does not ask again for 30 s", async () => {
    vi.useFakeTimers();
    const bad = show({}, false);
    vi.stubGlobal("fetch", bad);
    expect(await ollamaModelNumCtx("d")).toBeNull();
    expect(await ollamaModelNumCtx("d")).toBeNull();
    expect(bad).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    expect(await ollamaModelNumCtx("d")).toBeNull();
  });
});

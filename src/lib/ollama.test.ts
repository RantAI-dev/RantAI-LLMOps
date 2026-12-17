// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { listLoadedOllamaModels } from "@/lib/ollama";

afterEach(() => vi.unstubAllGlobals());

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

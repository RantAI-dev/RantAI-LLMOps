import { describe, expect, it } from "vitest";

import type { HostCapacity } from "@/lib/engine-deployer-types";
import {
  engineCompatibilityForFormat,
  estimateModelFit,
  extractArchDimensions,
  parseSizeToBytes,
} from "@/lib/model-fit";

const mockCapacity = (availGiB: number, allocGiB: number): HostCapacity => ({
  ts: "2026-12-29T00:00:00Z",
  memory: {
    totalBytes: 128 * 1024 ** 3,
    availableBytes: availGiB * 1024 ** 3,
    usedBytes: (128 - availGiB) * 1024 ** 3,
    reservedBufferBytes: 8 * 1024 ** 3,
    allocatableBytes: allocGiB * 1024 ** 3,
    enginesMemoryBytes: 0,
    otherHostMemoryBytes: 0,
  },
  cpu: { totalCores: 20, load1m: 1, load5m: 1, load15m: 1, allocatedEngineCores: 0, peregrineMaxCores: 8 },
  disk: { totalBytes: 1000 * 1024 ** 3, freeBytes: 260 * 1024 ** 3, minFreeBytes: 20 * 1024 ** 3, ok: true },
  guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
  engines: [],
  speech: [],
});

describe("model fit estimator", () => {
  it("extracts exact GGUF architecture dimensions and computes transparent KV cache bytes", () => {
    const dims = extractArchDimensions("gemma4", [
      { key: "gemma4.block_count", value: "42" },
      { key: "gemma4.embedding_length", value: "2560" },
      { key: "gemma4.attention.head_count", value: "8" },
      { key: "gemma4.attention.head_count_kv", value: "2" },
      { key: "gemma4.context_length", value: "65536" },
    ]);
    expect(dims).toEqual({
      layers: 42,
      heads: 8,
      kvHeads: 2,
      embeddingLength: 2560,
      trainedContext: 65536,
    });

    const res = estimateModelFit({
      weightBytes: 8 * 1024 ** 3,
      weightSource: "inspected-file",
      format: "GGUF v3",
      dims,
      targetContext: 8192,
      kvDtypeBytes: 2,
      capacity: mockCapacity(24, 16),
    });
    // 2 * 42 * 2 * (2560/8=320) * 8192 * 2 = 880,803,840 B
    expect(res.kvCacheBytes).toBe(2 * 42 * 2 * 320 * 8192 * 2);
    expect(res.verdict).toBe("fits");
    expect(res.engines.find((e) => e.engine === "Ollama")?.status).toBe("compatible");
    expect(res.engines.find((e) => e.engine === "vLLM")?.status).toBe("conversion-needed");
  });

  it("keeps KV cache null when dimensions are absent and flags exceeds accurately", () => {
    expect(parseSizeToBytes("8.5 GiB")).toBe(Math.round(8.5 * 1024 ** 3));
    expect(parseSizeToBytes("—")).toBeNull();

    const res = estimateModelFit({
      weightBytes: 20 * 1024 ** 3,
      weightSource: "registry-metadata",
      format: "SafeTensors",
      dims: extractArchDimensions(null, []),
      targetContext: 4096,
      kvDtypeBytes: 2,
      capacity: mockCapacity(13, 5),
    });
    expect(res.kvCacheBytes).toBeNull();
    expect(res.verdict).toBe("exceeds");
    expect(engineCompatibilityForFormat("SafeTensors").find((e) => e.engine === "vLLM")?.status).toBe("compatible");
  });
});

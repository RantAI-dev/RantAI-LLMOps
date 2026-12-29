/**
 * Pure, client-safe Model Fit & Engine Compatibility estimator.
 * Uses real host capacity and actual header/file sizes when available.
 * Every derived number is explicitly marked as an estimate; missing dimensions remain null ("—").
 */
import type { HostCapacity } from "@/lib/engine-deployer-types";

export type FitVerdict = "fits" | "tight" | "exceeds" | "unknown";

export type ArchDimensions = {
  layers: number | null;
  heads: number | null;
  kvHeads: number | null;
  embeddingLength: number | null;
  trainedContext: number | null;
};

export type ModelFitInput = {
  /** Exact file bytes (from inspector or parsed registry size), null if unknown. */
  weightBytes: number | null;
  weightSource: "inspected-file" | "registry-metadata" | "unknown";
  /** Artifact format: "GGUF", "SafeTensors", or other string. */
  format: string;
  /** Architecture numeric dimensions extracted from header facts, if present. */
  dims: ArchDimensions;
  /** Target inference context window in tokens. */
  targetContext: number;
  /** Bytes per KV cache element (2 = FP16/BF16, 1 = Q8/FP8). */
  kvDtypeBytes: 1 | 2;
  /** Live host memory capacity (null when deployer is unavailable). */
  capacity: HostCapacity | null;
};

export type EngineFitRow = {
  engine: "Ollama" | "Peregrine (CPU)" | "vLLM" | "SGLang";
  status: "compatible" | "conversion-needed" | "unknown";
  note: string;
};

export type ModelFitResult = {
  verdict: FitVerdict;
  verdictLabel: string;
  weightBytes: number | null;
  weightSource: ModelFitInput["weightSource"];
  kvCacheBytes: number | null;
  kvFormulaNote: string;
  runtimeOverheadBytes: number | null;
  totalEstimatedBytes: number | null;
  hostAvailableBytes: number | null;
  hostAllocatableBytes: number | null;
  hostTotalBytes: number | null;
  utilizationOfAvailable: number | null;
  effectiveContext: number;
  engines: EngineFitRow[];
};

/** Parse human size strings such as "4.8 GB", "512 MB", "1234 B" into bytes. */
export function parseSizeToBytes(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /^\s*([\d.,]+)\s*(B|KB|KiB|MB|MiB|GB|GiB|TB|TiB)\s*$/i.exec(raw);
  if (!m) return null;
  const num = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2].toUpperCase();
  const mult: Record<string, number> = {
    B: 1,
    KB: 1000,
    KIB: 1024,
    MB: 1000 ** 2,
    MIB: 1024 ** 2,
    GB: 1000 ** 3,
    GIB: 1024 ** 3,
    TB: 1000 ** 4,
    TIB: 1024 ** 4,
  };
  return Math.round(num * (mult[unit] ?? 1));
}

/** Extract numeric transformer dimensions from header `architectureFacts`. */
export function extractArchDimensions(
  architecture: string | null | undefined,
  facts: Array<{ key: string; value: string }> | undefined
): ArchDimensions {
  const empty: ArchDimensions = {
    layers: null,
    heads: null,
    kvHeads: null,
    embeddingLength: null,
    trainedContext: null,
  };
  if (!facts?.length) return empty;

  const findNum = (suffix: string): number | null => {
    const exact = architecture ? facts.find((f) => f.key === `${architecture}.${suffix}`) : undefined;
    const hit = exact ?? facts.find((f) => f.key.endsWith(`.${suffix}`));
    if (!hit) return null;
    const n = Number(hit.value);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };

  const heads = findNum("attention.head_count");
  const kvHeads = findNum("attention.head_count_kv") ?? heads;
  return {
    layers: findNum("block_count"),
    heads,
    kvHeads,
    embeddingLength: findNum("embedding_length"),
    trainedContext: findNum("context_length"),
  };
}

export function engineCompatibilityForFormat(format: string): EngineFitRow[] {
  const f = format.toLowerCase();
  const isGguf = f.includes("gguf");
  const isSt = f.includes("safetensor");

  if (isGguf) {
    return [
      { engine: "Ollama", status: "compatible", note: "Native GGUF serving via Ollama" },
      { engine: "Peregrine (CPU)", status: "compatible", note: "CPU-only GGUF serving without GPU VRAM" },
      { engine: "vLLM", status: "conversion-needed", note: "Requires SafeTensors weights for full/LoRA serving" },
      { engine: "SGLang", status: "conversion-needed", note: "Requires SafeTensors weights for radix/LoRA serving" },
    ];
  }
  if (isSt) {
    return [
      { engine: "vLLM", status: "compatible", note: "Native SafeTensors serving + multi-LoRA support" },
      { engine: "SGLang", status: "compatible", note: "Native SafeTensors serving + radix cache & LoRA" },
      { engine: "Ollama", status: "conversion-needed", note: "Requires GGUF export/quantization first" },
      { engine: "Peregrine (CPU)", status: "conversion-needed", note: "Requires GGUF export/quantization first" },
    ];
  }
  return [
    { engine: "Ollama", status: "unknown", note: "Inspect artifact header to confirm GGUF format" },
    { engine: "Peregrine (CPU)", status: "unknown", note: "Inspect artifact header to confirm GGUF format" },
    { engine: "vLLM", status: "unknown", note: "Inspect artifact header to confirm SafeTensors format" },
    { engine: "SGLang", status: "unknown", note: "Inspect artifact header to confirm SafeTensors format" },
  ];
}

export function estimateModelFit(input: ModelFitInput): ModelFitResult {
  const effectiveContext =
    input.dims.trainedContext !== null
      ? Math.min(input.targetContext, input.dims.trainedContext)
      : input.targetContext;

  const { layers, heads, kvHeads, embeddingLength } = input.dims;
  let kvCacheBytes: number | null = null;
  let kvFormulaNote = "KV cache not estimated: header lacks layer/head/embedding dimensions.";
  if (layers && heads && kvHeads && embeddingLength) {
    const headDim = Math.floor(embeddingLength / heads);
    if (headDim > 0) {
      kvCacheBytes = 2 * layers * kvHeads * headDim * effectiveContext * input.kvDtypeBytes;
      kvFormulaNote = `2 × ${layers} layers × ${kvHeads} KV heads × ${headDim} head_dim × ${effectiveContext.toLocaleString("en-US")} ctx × ${input.kvDtypeBytes} B`;
    }
  }

  const weightBytes = input.weightBytes && input.weightBytes > 0 ? input.weightBytes : null;
  const runtimeOverheadBytes =
    weightBytes !== null ? Math.round(weightBytes * 0.12) + 512 * 1024 * 1024 : null;
  const totalEstimatedBytes =
    weightBytes !== null && runtimeOverheadBytes !== null
      ? weightBytes + (kvCacheBytes ?? 0) + runtimeOverheadBytes
      : null;

  const hostAvailableBytes = input.capacity ? input.capacity.memory.availableBytes : null;
  const hostAllocatableBytes = input.capacity ? input.capacity.memory.allocatableBytes : null;
  const hostTotalBytes = input.capacity ? input.capacity.memory.totalBytes : null;

  let verdict: FitVerdict = "unknown";
  let verdictLabel = "Unknown (missing weight size or live host capacity)";
  let utilizationOfAvailable: number | null = null;

  if (totalEstimatedBytes !== null && hostAvailableBytes !== null && hostAvailableBytes > 0) {
    utilizationOfAvailable = totalEstimatedBytes / hostAvailableBytes;
    if (hostAllocatableBytes !== null && totalEstimatedBytes <= hostAllocatableBytes * 0.85) {
      verdict = "fits";
      verdictLabel = "Estimated to fit comfortably within allocatable host memory";
    } else if (totalEstimatedBytes <= hostAvailableBytes) {
      verdict = "tight";
      verdictLabel = "Tight fit — leaves less than recommended guardrail memory buffer";
    } else {
      verdict = "exceeds";
      verdictLabel = "Exceeds currently available host memory";
    }
  }

  return {
    verdict,
    verdictLabel,
    weightBytes,
    weightSource: input.weightSource,
    kvCacheBytes,
    kvFormulaNote,
    runtimeOverheadBytes,
    totalEstimatedBytes,
    hostAvailableBytes,
    hostAllocatableBytes,
    hostTotalBytes,
    utilizationOfAvailable,
    effectiveContext,
    engines: engineCompatibilityForFormat(input.format),
  };
}

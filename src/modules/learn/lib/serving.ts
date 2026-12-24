/** The arithmetic of lessons E2 (the KV cache), E5 (batching), E6 (the roofline) and E7 (tiled attention). Nothing here is measured. */
import { MICRO_CONFIG, microParamCount } from "@/modules/learn/lib/micro";
import { PRESETS, kvBytesPerToken, type ModelShape } from "@/modules/learn/lib/param-count";

// ---------------------------------------------------------------------------------------------------------------------
// E2: the KV cache
// ---------------------------------------------------------------------------------------------------------------------

export type KvModel = { id: string; label: string; layers: number; kvHeads: number; headDim: number; params: number; source: string };

const qwen3 = PRESETS.find((p) => p.id === "qwen3-4b")!;
const shapeOf = (m: Pick<KvModel, "layers" | "kvHeads" | "headDim">): ModelShape => ({ vocab: 0, hidden: 0, layers: m.layers, heads: m.kvHeads, kvHeads: m.kvHeads, headDim: m.headDim, ffn: 0, tied: true });

/** Shapes read from each model's config.json (layers, key/value heads, head width); the cache needs nothing else. */
export const KV_MODELS: KvModel[] = [
  { id: "micro", label: "this course's", layers: MICRO_CONFIG.layers, kvHeads: MICRO_CONFIG.heads, headDim: MICRO_CONFIG.dim / MICRO_CONFIG.heads, params: microParamCount(MICRO_CONFIG), source: "the course's own model: 2 layers, 4 heads of width 8" },
  { id: "360m", label: "SmolLM2 360M", layers: 32, kvHeads: 5, headDim: 64, params: 3.6e8, source: "SmolLM2-360M config.json: 32 layers, 15 query heads, 5 key/value heads of width 64" },
  { id: "1_5b", label: "Qwen2.5 1.5B", layers: 28, kvHeads: 2, headDim: 128, params: 1.5e9, source: "Qwen2.5-1.5B config.json: 28 layers, 12 query heads, 2 key/value heads of width 128" },
  { id: "4b", label: "Qwen3 4B", layers: qwen3.shape.layers, kvHeads: qwen3.shape.kvHeads, headDim: qwen3.shape.headDim!, params: qwen3.published, source: "Qwen3-4B config.json: 36 layers, 32 query heads, 8 key/value heads of width 128" },
  { id: "9b", label: "Gemma 2 9B", layers: 42, kvHeads: 8, headDim: 256, params: 9.24e9, source: "gemma-2-9b config.json: 42 layers, 16 query heads, 8 key/value heads of width 256" },
];

/** Bytes of cache per token: 2 (keys and values) x layers x key/value heads x head width x bytes per number. */
export const kvPerToken = (m: Pick<KvModel, "layers" | "kvHeads" | "headDim">, bytesPerNumber: number): number => kvBytesPerToken(shapeOf(m), bytesPerNumber);

/** Weights at about 4.5 bits per weight (the Q4_K rate of lesson E1), in bytes. */
export const weightBytesQ4 = (params: number): number => (params * 4.5) / 8;

// ---------------------------------------------------------------------------------------------------------------------
// E5: serving several conversations (stated costs, not measurements)
// ---------------------------------------------------------------------------------------------------------------------

/** Cost units: one read of the weights = 1; reading a whole prompt = 2.4; one conversation's own cache read per step = 0.6 x 0.18. */
export const SERVE_COST = { weights: 1, prefix: 2.4, own: 0.6, ownShare: 0.18, steps: 6 } as const;

/** Total time (in cost units) to serve `users` conversations: batched or one after the other, with the prompt shared or not. */
export function serveTotal(users: number, batch: boolean, share: boolean): number {
  const { weights, prefix, own, ownShare, steps } = SERVE_COST;
  const ownRead = steps * own * ownShare; // one conversation's own cache read, over all its steps
  // one at a time, every conversation reads the whole model for every token (and its own cache); batched, the weights are read once per step
  return batch ? (share ? prefix : prefix * users) + steps * weights + ownRead * users : users * (prefix + steps * weights + ownRead);
}

/** How much more work is done in the same time when batched, against serving the conversations one at a time. */
export const serveGain = (users: number, batch: boolean, share: boolean): number => serveTotal(users, false, false) / serveTotal(users, batch, share);

// ---------------------------------------------------------------------------------------------------------------------
// E6: the roofline
// ---------------------------------------------------------------------------------------------------------------------

/** The point where the roof turns flat: peak GFLOP/s divided by GB/s, in FLOP per byte. */
export const ridgePoint = (peakGflops: number, gbPerS: number): number => peakGflops / gbPerS;
/** Attainable GFLOP/s of an operation of the given arithmetic intensity (FLOP per byte). */
export const attainable = (peakGflops: number, gbPerS: number, intensity: number): number => Math.min(peakGflops, intensity * gbPerS);
/** FLOP per byte of decoding `batch` sequences at once: one multiply-add (2 FLOPs) per weight per sequence, one read of the weight. */
export const decodeIntensity = (batch: number, bytesPerWeight: number): number => (2 * batch) / bytesPerWeight;
/** The speed limit of single-stream decoding: bandwidth divided by the bytes one token must read. */
export const decodeBound = (gbPerS: number, params: number, bitsPerWeight: number): number => (gbPerS * 1e9) / ((params * bitsPerWeight) / 8);

export type RoofOp = { id: string; name: string; intensity: number };
export const roofOps = (batch: number, bits: number): RoofOp[] => {
  const bytes = bits / 8;
  return [
    { id: "decode", name: `decode, batch ${batch}`, intensity: decodeIntensity(batch, bytes) },
    { id: "prefill", name: "prefill (1k prompt)", intensity: decodeIntensity(1024, bytes) },
    { id: "attn", name: "attention over the cache", intensity: 1 },
    { id: "matmul", name: "a dense matrix×matrix", intensity: 64 / bytes },
  ];
};

// ---------------------------------------------------------------------------------------------------------------------
// E7: tiled attention
// ---------------------------------------------------------------------------------------------------------------------

/** MB held for one head if the whole N x N score matrix is written out (4-byte floats). */
export const scoreMatrixMB = (n: number): number => (n * n * 4) / 1e6;
/** MB held with tiling: one tile (never larger than the matrix) plus the running maximum and sum of every row (8 bytes a row). */
export const tiledMB = (n: number, tile: number): number => (Math.min(tile, n) ** 2 * 4 + n * 8) / 1e6;

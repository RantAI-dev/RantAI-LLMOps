/**
 * Parameter counts of a decoder-only transformer from its configuration alone, line by line, so that a lesson can show
 * where every parameter lives. The shape follows the Llama family: grouped-query attention, a gated (SwiGLU) MLP with
 * three matrices, RMSNorm gains, no biases, and a head that is either its own matrix or tied to the embedding.
 */

export type ModelShape = {
  vocab: number;
  hidden: number;
  layers: number;
  heads: number;
  /** Key-value heads: equal to `heads` for ordinary multi-head attention, fewer for grouped-query attention. */
  kvHeads: number;
  /** Width of one head; defaults to hidden / heads (some models set it separately). */
  headDim?: number;
  /** Width of the MLP's inner layer. */
  ffn: number;
  /** True when the output head reuses the embedding matrix. */
  tied: boolean;
  /** Gated MLP has gate, up and down matrices (three); a plain MLP has two. */
  gated?: boolean;
  /** Per-head RMSNorm gains on queries and keys, as in Qwen3. */
  qkNorm?: boolean;
};

export type CountLine = { id: string; label: string; perLayer: number; times: number; total: number; note: string };
export type Count = { lines: CountLine[]; total: number; embedding: number; nonEmbedding: number; headDim: number; perLayer: number };

export const headDimOf = (s: ModelShape): number => s.headDim ?? s.hidden / s.heads;

export function countParams(s: ModelShape): Count {
  const hd = headDimOf(s);
  const q = s.hidden * s.heads * hd;
  const kv = s.hidden * s.kvHeads * hd;
  const o = s.heads * hd * s.hidden;
  const mlp = (s.gated === false ? 2 : 3) * s.hidden * s.ffn;
  const norms = 2 * s.hidden + (s.qkNorm ? 2 * hd : 0);
  const line = (id: string, label: string, perLayer: number, times: number, note: string): CountLine => ({ id, label, perLayer, times, total: perLayer * times, note });
  const lines: CountLine[] = [
    line("embedding", "Token embedding", s.vocab * s.hidden, 1, `${s.vocab} rows of ${s.hidden}`),
    line("wq", "Attention: queries", q, s.layers, `${s.hidden} x ${s.heads} heads x ${hd}`),
    line("wk", "Attention: keys", kv, s.layers, `${s.hidden} x ${s.kvHeads} key-value heads x ${hd}`),
    line("wv", "Attention: values", kv, s.layers, `${s.hidden} x ${s.kvHeads} key-value heads x ${hd}`),
    line("wo", "Attention: output projection", o, s.layers, `${s.heads} x ${hd} x ${s.hidden}`),
    line("mlp", "MLP", mlp, s.layers, `${s.gated === false ? 2 : 3} matrices of ${s.hidden} x ${s.ffn}`),
    line("norms", "Normalisation gains", norms, s.layers, s.qkNorm ? "two per layer, plus one per head width each for queries and keys" : "two per layer"),
    line("finalNorm", "Final normalisation", s.hidden, 1, "one gain per channel"),
    line("head", "Output head", s.tied ? 0 : s.vocab * s.hidden, 1, s.tied ? "tied to the embedding: no extra parameters" : `${s.hidden} x ${s.vocab}`),
  ];
  const total = lines.reduce((a, l) => a + l.total, 0);
  const embedding = lines[0].total + lines[8].total;
  return { lines, total, embedding, nonEmbedding: total - embedding, headDim: hd, perLayer: q + 2 * kv + o + mlp + norms };
}

/** Bytes needed to hold the key and value of every layer for one token. */
export function kvBytesPerToken(s: ModelShape, bytesPerNumber: number): number {
  return 2 * s.layers * s.kvHeads * headDimOf(s) * bytesPerNumber;
}

export type Preset = {
  id: string;
  label: string;
  shape: ModelShape;
  /** The total published for the model (the hub's safetensors metadata, or the commonly quoted figure for Llama 2). */
  published: number;
  source: string;
};

/** Shapes read from each model's config.json on the Hugging Face hub; totals from the hub's safetensors metadata (Llama 2 7B: the commonly quoted figure). */
export const PRESETS: Preset[] = [
  {
    id: "llama2-7b",
    label: "Llama 2 7B",
    shape: { vocab: 32000, hidden: 4096, layers: 32, heads: 32, kvHeads: 32, ffn: 11008, tied: false },
    published: 6_738_415_616,
    source: "Llama-2-7b-hf config.json; the commonly quoted total",
  },
  {
    id: "mistral-7b",
    label: "Mistral 7B v0.1",
    shape: { vocab: 32000, hidden: 4096, layers: 32, heads: 32, kvHeads: 8, ffn: 14336, tied: false },
    published: 7_241_732_096,
    source: "Mistral-7B-v0.1 config.json and its safetensors total",
  },
  {
    id: "llama3-8b",
    label: "Llama 3 8B",
    shape: { vocab: 128256, hidden: 4096, layers: 32, heads: 32, kvHeads: 8, ffn: 14336, tied: false },
    published: 8_030_261_248,
    source: "Meta-Llama-3-8B config.json and its safetensors total",
  },
  {
    id: "qwen3-4b",
    label: "Qwen3 4B",
    shape: { vocab: 151936, hidden: 2560, layers: 36, heads: 32, kvHeads: 8, headDim: 128, ffn: 9728, tied: true, qkNorm: true },
    published: 4_022_468_096,
    source: "Qwen3-4B config.json and its safetensors total",
  },
];

import { makeRng } from "@/modules/learn/lib/rng";

/*
 * The catalogue snapshot behind track G (December 2026): 33 open models read from `figures/data/models.json`.
 * Everything here is plain functions over that table so the figures, the lessons' exercises and the tests agree.
 * A row's `source` says where its detail came from (the catalogue's own description, the publisher's card, or derived);
 * `unverified` lists the fields that could not be checked against a model card; `verified` says what was.
 */

export type Experts = { routed?: number | null; shared?: number | null; topk?: number | null; routing?: string; latent?: number };
export type Attn = { kind: string; ratio?: string; window?: number; cache?: string; cache_kb_per_token?: number; linear_layers?: number; full_layers?: number };
export type Model = {
  id: string;
  name: string;
  publisher: string;
  arch: string;
  params_b: number;
  context: number;
  licence: string;
  licence_class: "open" | "open-with-conditions" | "community" | "non-commercial" | "unknown";
  family: "dense" | "moe" | "hybrid-ssm" | "hybrid-linear" | "hybrid-conv" | "looped" | "ternary" | "drafter";
  /** Parameters used per token, in billions; null when the snapshot does not state it. */
  active_b: number | null;
  active_note?: string;
  effective_b?: number;
  layers?: number;
  d_model?: number;
  n_head?: number;
  n_kv?: number;
  d_head?: number;
  experts?: Experts;
  attn?: Attn | null;
  loop?: { from: number; to: number; times: number };
  bits?: number;
  multimodal?: string;
  notes: string[];
  source: "card" | "catalogue" | "derived";
  /** File size of the smallest published build, in bytes. */
  smallest_bytes: number;
  smallest_quant: string;
  unverified?: string[];
  verified?: string;
};
export type Catalog = { snapshot: string; count: number; models: Model[] };

/** Checks the shape of the table and returns it typed. */
export function parseCatalog(raw: unknown): Catalog {
  const c = raw as Catalog;
  if (!c || !Array.isArray(c.models) || c.models.length !== c.count) throw new Error("the model table is malformed");
  return c;
}

export const FAMILY = {
  dense: { label: "dense", cls: "fill-info", swatch: "bg-info" },
  moe: { label: "mixture of experts", cls: "fill-purple", swatch: "bg-purple" },
  "hybrid-ssm": { label: "state-space hybrid", cls: "fill-success", swatch: "bg-success" },
  "hybrid-linear": { label: "linear-attention hybrid", cls: "fill-pink", swatch: "bg-pink" },
  "hybrid-conv": { label: "convolution hybrid", cls: "fill-warning", swatch: "bg-warning" },
  looped: { label: "looped", cls: "fill-primary", swatch: "bg-primary" },
  ternary: { label: "ternary", cls: "fill-danger", swatch: "bg-danger" },
  drafter: { label: "drafter", cls: "fill-ink-faint", swatch: "bg-ink-faint" },
} as const;

export const LICENCE = {
  open: { label: "open — use it for anything", cls: "fill-success", swatch: "bg-success" },
  "open-with-conditions": { label: "open, with conditions", cls: "fill-info", swatch: "bg-info" },
  community: { label: "community licence — read the limits", cls: "fill-warning", swatch: "bg-warning" },
  "non-commercial": { label: "research only — no commercial use", cls: "fill-danger", swatch: "bg-danger" },
  unknown: { label: "unstated", cls: "fill-ink-faint", swatch: "bg-ink-faint" },
} as const;

/** 1.5 -> "1.50 B", 2780 -> "2.78 T", 0.36 -> "360 M"; null -> "–". */
export const fmtB = (b: number | null | undefined): string =>
  b == null ? "–" : b >= 1000 ? `${(b / 1000).toFixed(2)} T` : b >= 1 ? `${b.toFixed(b < 10 ? 2 : 0)} B` : `${(b * 1000).toFixed(0)} M`;

/** 8192 -> "8k", 1048576 -> "1M". */
export const fmtCtx = (c: number): string => (c >= 1e6 ? `${(c / 1e6).toFixed(0)}M` : c >= 1024 ? `${(c / 1024).toFixed(0)}k` : String(c));

/** Share of the parameters that take part in one token; null when the active count is not stated. */
export const activeFraction = (m: Model): number | null => (m.active_b == null ? null : m.active_b / m.params_b);

/** Bits the smallest published file spends per parameter. */
export const bitsPerWeight = (m: Model): number => (m.smallest_bytes * 8) / (m.params_b * 1e9);

/** Rows that route to experts (G3), including the hybrids and the looped model. */
export const sparseRows = (ms: readonly Model[]): Model[] => ms.filter((m) => m.experts || m.family === "moe");

export const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];

/** What g1 draws: every model with a stated active count (a model without one has no honest vertical position), and the ones left out. */
export function placeModels(ms: readonly Model[], hideHuge: boolean): { placed: Model[]; unplaced: Model[] } {
  const all = hideHuge ? ms.filter((m) => m.params_b <= 100) : [...ms];
  return { placed: all.filter((m) => m.active_b != null), unplaced: all.filter((m) => m.active_b == null) };
}

// ------------------------------------------------------------------ g3: routing

export const ROUTER_BASE = [2.1, 1.4, 0.7, 0.1, -0.6, -1.2, -1.8, -2.4];
export const softmaxW = (z: readonly number[]): number[] => {
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  const s = e.reduce((p, q) => p + q, 0);
  return e.map((x) => x / s);
};
export const sigmoidW = (z: readonly number[]): number[] => z.map((x) => 1 / (1 + Math.exp(-x)));
/** Square-root softplus, normalised to add to 1 (DeepSeek-V4.1's router, as the snapshot describes it). */
export const sqrtSoftplusW = (z: readonly number[]): number[] => {
  const v = z.map((x) => Math.sqrt(Math.log(1 + Math.exp(x))));
  const s = v.reduce((p, q) => p + q, 0) || 1;
  return v.map((x) => x / s);
};
export const ROUTERS = [
  { id: "softmax", label: "softmax", fn: softmaxW, who: "Qwen3, OLMoE, Muse Spark", cls: "fill-purple", note: "— a fixed budget, shared out" },
  { id: "sigmoid", label: "sigmoid", fn: sigmoidW, who: "Kolibri-1", cls: "fill-info", note: "— nothing forces them to compete" },
  { id: "sqrt-softplus", label: "√softplus", fn: sqrtSoftplusW, who: "DeepSeek-V4.1", cls: "fill-success", note: "— a fixed budget, shared out" },
] as const;

/** The chosen experts (indices) and each chosen expert's share of the chosen total, in percent. */
export function routeTopK(w: readonly number[], k: number): { chosen: number[]; pct: number[] } {
  const order = w.map((v, i) => [i, v] as const).sort((p, q) => q[1] - p[1]).slice(0, k);
  const tot = order.reduce((p, [, v]) => p + v, 0) || 1;
  const pct = new Array<number>(w.length).fill(0);
  for (const [i, v] of order) pct[i] = (100 * v) / tot;
  return { chosen: order.map(([i]) => i), pct };
}

// ------------------------------------------------------------------ g4: the cache

/** KiB of 16-bit key/value cache one token adds, from what the snapshot states about the model; null when it states nothing usable. */
export function kvKiBPerToken(m: Model): { kb: number; how: string } | null {
  if (m.attn?.cache_kb_per_token) return { kb: (m.attn.cache_kb_per_token * 1000) / 1024, how: "stated in the snapshot" };
  if (m.layers && m.n_kv && m.d_head) return { kb: (2 * m.layers * m.n_kv * m.d_head * 2) / 1024, how: "derived from its shape" };
  if (m.attn?.kind === "compressed-latent" && m.layers) return { kb: (m.layers * 512 * 2) / 1024, how: "one 512-wide latent, as the entry describes it" };
  return null;
}
export const cacheGiB = (kbPerToken: number, ctx: number): number => (kbPerToken * ctx) / 1024 / 1024;

/** What the cache costs in the colour code of g4/g5: green under 2 GiB, amber to 8, red beyond. */
export const cacheTone = (gib: number): "ok" | "mid" | "high" => (gib > 8 ? "high" : gib > 2 ? "mid" : "ok");

/** Share of an all-full-attention cache kept by a sliding-window stack with `ratio` sliding layers per full one. */
export function slidingKeep(layers: number, slidingPerFull: number, window: number, ctx: number): number {
  const full = layers / (slidingPerFull + 1);
  return (full * ctx + (layers - full) * Math.min(window, ctx)) / (layers * ctx);
}

// ------------------------------------------------------------------ g5: stacks

export type LayerKind = "attn" | "linear" | "window" | "ssm" | "mlp";
/** KiB per token of one full-attention layer: 8 KV heads of width 128, 16-bit (Qwen3 4B's real shape, assumed for the others). */
export const KV_PER_FULL_LAYER_KIB = (8 * 128 * 2 * 2) / 1024;
export const STACKS: { name: string; sub: string; layers: number; pattern: (i: number) => LayerKind; shapeNote: string }[] = [
  { name: "Qwen3 4B", sub: "every layer is full attention", layers: 36, pattern: () => "attn", shapeNote: "real shape" },
  { name: "Ornith 1.0 9B", sub: "24 Gated-DeltaNet to 8 full (3:1)", layers: 32, pattern: (i) => ((i + 1) % 4 === 0 ? "attn" : "linear"), shapeNote: "shape assumed" },
  { name: "Kolibri-1", sub: "4 sliding-window to 1 full layer", layers: 50, pattern: (i) => ((i + 1) % 5 === 0 ? "attn" : "window"), shapeNote: "shape assumed" },
  { name: "Nemotron-H 8B", sub: "Mamba-2 and MLP, 4 attention of 52", layers: 52, pattern: (i) => (i % 13 === 6 ? "attn" : i % 2 ? "mlp" : "ssm"), shapeNote: "placement and shape assumed" },
];
export const attentionLayers = (st: { layers: number; pattern: (i: number) => LayerKind }): number => {
  let n = 0;
  for (let i = 0; i < st.layers; i++) if (st.pattern(i) === "attn") n++;
  return n;
};
/** GiB of cache a stack holds at `ctx` tokens: only full-attention layers grow one. */
export const stackCacheGiB = (st: { layers: number; pattern: (i: number) => LayerKind }, ctx: number): number => cacheGiB(attentionLayers(st) * KV_PER_FULL_LAYER_KIB, ctx);

// ------------------------------------------------------------------ g6: the loop

export const LOOP = { layers: 24, from: 6, to: 17, times: 3, total: 26.4, active: 3.4, effectiveAt3: 5.4 };
/** Active parameters the looped block holds: (effective - active) / (times - 1) = 1.0 B. */
export const LOOP_BLOCK_B = (LOOP.effectiveAt3 - LOOP.active) / (LOOP.times - 1);
/** The layers a token walks, in order (0-based): the first six, the looped block `times` times, the last six. */
export function loopWalk(times: number): number[] {
  const walk: number[] = [];
  for (let i = 0; i < LOOP.from; i++) walk.push(i);
  for (let r = 0; r < times; r++) for (let i = LOOP.from; i <= LOOP.to; i++) walk.push(i);
  for (let i = LOOP.to + 1; i < LOOP.layers; i++) walk.push(i);
  return walk;
}
export const effectiveB = (times: number): number => LOOP.active + (times - 1) * LOOP_BLOCK_B;

// ------------------------------------------------------------------ g9: drafting

export const DRAFT = { taps: [1, 9, 17, 25, 33], targetLayers: 36, maxBlock: 7 };
/** Tokens expected per target pass with independent acceptance `a` and `gamma` drafted tokens: (1 - a^(gamma+1)) / (1 - a). */
export const expectedTokens = (a: number, gamma: number): number => (a >= 1 ? gamma + 1 : (1 - Math.pow(a, gamma + 1)) / (1 - a));
/** How many of `k` drafted tokens survive verification in the figure's seeded draw (stops at the first mismatch). */
export function acceptedPrefix(k: number, acc: number, seed = 7): number {
  const r = makeRng(seed);
  let n = 0;
  for (let i = 0; i < k; i++) {
    if (r.next() >= acc) break;
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ g8, g10: grouped lists

export const MODES = [
  { key: "switch", title: "A switch in the template", detail: "The chat template takes a flag; the model was trained with and without a thinking block. One set of weights, two behaviours.", who: ["qwen3-4b", "qwen3-1.7b", "qwen3-0.6b", "ornith-1.0-9b", "gemma-sea-lion-v4.5-e2b-it", "llama-sea-lion-v3.5-8b-r"] },
  { key: "variant", title: "A separate post-trained model", detail: "Two releases from one base: an instruct model that answers, and a reasoning model that thinks first.", who: ["llama-sea-lion-v3-8b-it", "llama-sea-lion-v3.5-8b-r"] },
  { key: "effort", title: "An effort level, or a token budget", detail: "Low to extra-high, or a budget of tokens, set in the request or the system prompt. The model learned to spend more tokens at higher settings.", who: ["muse-spark-open-816b", "kolibri-1", "nemotron-3-ultra-550b"] },
  { key: "none", title: "No thinking at all", detail: "Every token is answer. Cheaper and more predictable, which for a coding model under a tool loop is often what you want.", who: ["qwen3-coder-30b-a3b-instruct", "qwen2.5-coder-7b-instruct"] },
] as const;

/** The SEA-LION lineage: base and method per model. The original's probe scores and speeds are not part of this table. */
export const LINEAGE: { id: string; base: string; method: string }[] = [
  { id: "llama-sea-lion-v3-8b-it", base: "Llama 3.1 8B", method: "continued pretraining, then instruction tuning" },
  { id: "llama-sea-lion-v3.5-8b-r", base: "Llama 3.1 8B", method: "the same base, tuned into a switchable reasoner" },
  { id: "gemma-sea-lion-v4-4b-vl", base: "Gemma 3 4B", method: "post-training with a vision tower" },
  { id: "nemotron-sea-lion-v4.8-30b-a3b", base: "Nemotron 3 Nano 30B-A3B", method: "SFT and on-policy distillation" },
  { id: "apertus-sea-lion-v4-8b-it", base: "Apertus 8B", method: "post-training on 6.4 M open instruction pairs" },
  { id: "gemma-sea-lion-v4.5-e2b-it", base: "Gemma 4 E2B", method: "logit distillation from a 31 B teacher, then merged" },
];

/**
 * How a next-token distribution is turned into one token: temperature, top-k and top-p ("nucleus") filtering, then a draw.
 * The order used here is the common one: scale the logits by the temperature and take the softmax, keep the k most likely,
 * then keep the smallest set of those whose probabilities add up to p, and renormalise what is left. (Real inference
 * engines let you reorder the steps; the lesson says so.)
 */

export type SamplingConfig = {
  /** 0 means greedy: all the probability on the largest logit. */
  temperature: number;
  /** Keep only this many of the most likely tokens; 0 or undefined keeps all. */
  topK?: number;
  /** Keep the smallest set whose probabilities add to at least this; 1 or undefined keeps all. */
  topP?: number;
};

/** Softmax of logits / temperature, computed stably. Temperature 0 gives a one-hot on the first largest logit. */
export function softmaxT(logits: ArrayLike<number>, temperature = 1): number[] {
  const n = logits.length;
  const out = new Array<number>(n).fill(0);
  let best = 0;
  for (let i = 1; i < n; i++) if (logits[i] > logits[best]) best = i;
  if (temperature <= 0) {
    out[best] = 1;
    return out;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.exp((logits[i] - logits[best]) / temperature);
    sum += out[i];
  }
  return out.map((v) => v / sum);
}

/** Indices from the most to the least likely; ties keep their original order. */
export function rankOf(probs: ArrayLike<number>): number[] {
  return Array.from({ length: probs.length }, (_, i) => i).sort((a, b) => probs[b] - probs[a] || a - b);
}

const renormalise = (xs: number[]): number[] => {
  const s = xs.reduce((a, b) => a + b, 0);
  return s > 0 ? xs.map((v) => v / s) : xs;
};

/** Zeroes all but the k most likely tokens and renormalises. k of 0 or more than the vocabulary keeps everything. */
export function applyTopK(probs: ArrayLike<number>, k: number): number[] {
  const p = Array.from(probs);
  if (!(k > 0) || k >= p.length) return p;
  const keep = new Set(rankOf(p).slice(0, Math.floor(k)));
  return renormalise(p.map((v, i) => (keep.has(i) ? v : 0)));
}

/** Keeps the fewest most-likely tokens whose probabilities add up to at least `top`, and renormalises. Always keeps one. */
export function applyTopP(probs: ArrayLike<number>, top: number): number[] {
  const p = Array.from(probs);
  if (!(top < 1)) return p;
  const order = rankOf(p);
  const keep = new Set<number>();
  let cumulative = 0;
  for (const i of order) {
    keep.add(i);
    cumulative += p[i];
    if (cumulative >= top - 1e-12) break;
  }
  return renormalise(p.map((v, i) => (keep.has(i) ? v : 0)));
}

/** The distribution a sampler would draw from. */
export function distribution(logits: ArrayLike<number>, cfg: SamplingConfig): number[] {
  let p = softmaxT(logits, cfg.temperature);
  if (cfg.topK) p = applyTopK(p, cfg.topK);
  if (cfg.topP !== undefined) p = applyTopP(p, cfg.topP);
  return p;
}

/** Inverse-CDF draw: the token whose cumulative probability first exceeds u, for u in [0, 1). */
export function drawIndex(probs: ArrayLike<number>, u: number): number {
  let acc = 0;
  let last = 0;
  for (let i = 0; i < probs.length; i++) {
    if (probs[i] > 0) last = i;
    acc += probs[i];
    if (u < acc) return i;
  }
  return last;
}

/** Entropy in nats. */
export function entropy(probs: ArrayLike<number>): number {
  let h = 0;
  for (let i = 0; i < probs.length; i++) if (probs[i] > 0) h -= probs[i] * Math.log(probs[i]);
  return h;
}

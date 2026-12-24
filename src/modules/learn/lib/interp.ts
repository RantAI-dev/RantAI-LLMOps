import { MICRO_CORPORA, makeMicroStream, microEncode } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, forward, type MicroParams, type Trace } from "@/modules/learn/lib/micro";

/**
 * Lessons F2 to F4 on the course's model: the logit lens, a steering vector found as a difference of mean states and added
 * back at run time, and a reliability table. The residual stream has `layers + 1` stages: 0 is the embeddings and `layers`
 * is what the final normalisation reads (the same numbering as `ForwardOptions.hook`).
 */
const CFG = MICRO_CONFIG;
const D = CFG.dim;
const V = CFG.vocab;

/** The residual stream at `stage` for every position (T x dim). */
export const streamAt = (tr: Trace, stage: number): Float64Array => (stage === 0 ? tr.x0 : tr.layers[stage - 1].x2);

export type Guess = { id: number; p: number };

/** Top-k words, with probabilities, of one row of scores. */
function topOf(scores: ArrayLike<number>, k: number): Guess[] {
  let mx = -Infinity;
  for (let i = 0; i < scores.length; i++) mx = Math.max(mx, scores[i]);
  let sum = 0;
  for (let i = 0; i < scores.length; i++) sum += Math.exp(scores[i] - mx);
  return Array.from({ length: scores.length }, (_, i) => ({ id: i, p: Math.exp(scores[i] - mx) / sum }))
    .sort((a, b) => b.p - a.p || a.id - b.id)
    .slice(0, k);
}

/**
 * The logit lens: for every stage and position, the top words you get by applying the FINAL normalisation and the output head
 * (the embedding table read backwards) to that stage's stream as if the model had stopped there. Result: [stage][position].
 */
export function logitLens(params: MicroParams, ids: readonly number[], k = 4): Guess[][][] {
  const tr = forward(CFG, params, ids);
  const out: Guess[][][] = [];
  for (let stage = 0; stage <= CFG.layers; stage++) {
    const x = streamAt(tr, stage);
    const perPos: Guess[][] = [];
    for (let t = 0; t < tr.T; t++) {
      let ss = 0;
      for (let d = 0; d < D; d++) ss += x[t * D + d] ** 2;
      const r = 1 / Math.sqrt(ss / D + CFG.eps);
      const scores = new Float64Array(V);
      for (let v = 0; v < V; v++) {
        let s = 0;
        for (let d = 0; d < D; d++) s += x[t * D + d] * r * params.finalNorm[d] * params.emb[v * D + d];
        scores[v] = s;
      }
      perPos.push(topOf(scores, k));
    }
    out.push(perPos);
  }
  return out;
}

/** The difference of the mean last-position states of two sets of texts at one stage, scaled to length 1. */
export function contrastDirection(params: MicroParams, plus: readonly string[], minus: readonly string[], stage: number): Float64Array {
  const mean = (texts: readonly string[]) => {
    const acc = new Float64Array(D);
    for (const text of texts) {
      const tr = forward(CFG, params, microEncode(text));
      const x = streamAt(tr, stage);
      for (let d = 0; d < D; d++) acc[d] += x[(tr.T - 1) * D + d] / texts.length;
    }
    return acc;
  };
  const a = mean(plus);
  const b = mean(minus);
  const v = new Float64Array(D);
  let nn = 0;
  for (let d = 0; d < D; d++) {
    v[d] = a[d] - b[d];
    nn += v[d] * v[d];
  }
  nn = Math.sqrt(nn) || 1;
  for (let d = 0; d < D; d++) v[d] /= nn;
  return v;
}

/**
 * The next-word probabilities with `alpha` times the direction added to the last position's stream at `stage`. `alpha` is a
 * multiple of that position's own length (the normaliser in front of every block divides by it, so a fixed vector would mean
 * something different at every depth).
 */
export function steerProbs(params: MicroParams, ids: readonly number[], dir: ArrayLike<number>, stage: number, alpha: number): Float64Array {
  const tr = forward(CFG, params, ids, {
    hook: (s, x, T) => {
      if (s !== stage || !alpha) return;
      const t = T - 1;
      let nn = 0;
      for (let d = 0; d < D; d++) nn += x[t * D + d] ** 2;
      const scale = alpha * Math.sqrt(nn);
      for (let d = 0; d < D; d++) x[t * D + d] += scale * dir[d];
    },
  });
  const row = tr.logits.slice((tr.T - 1) * V, tr.T * V);
  let mx = -Infinity;
  for (const s of row) mx = Math.max(mx, s);
  const e = row.map((s) => Math.exp(s - mx));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((s) => s / z);
}

/** The prompt the steering figure continues, and the two ways it is pushed. */
export const STEER_PROMPT = "ana reads the book . ben mends the";
export const STEER_SETS = {
  // sentences whose next word is "map" (after writes or paints) against sentences whose next word is a lamp or a door (after mends or sells)
  map: { plus: ["ana writes the", "cy paints the", "dee writes the", "fay paints the"], minus: ["ana mends the", "cy sells the", "dee mends the", "fay sells the"] },
  // states that expect a verb (a name was just read) against states that expect an object (a "the" was just read)
  verb: { plus: ["ana reads the book . ben", "cy sells the map . dee", "eli writes the door . fay", "ana"], minus: ["ana reads the", "cy sells the", "eli writes the", "dee mends the"] },
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// F4: is the model's confidence worth anything?
// ---------------------------------------------------------------------------------------------------------------------

export type Prediction = { conf: number; ok: boolean };
let held: Prediction[] | null = null;

/** Every prediction the model makes over the held-out text: the probability of its top choice, and whether it was right. */
export function heldOutPredictions(params: MicroParams): Prediction[] {
  if (held) return held;
  const text = makeMicroStream(MICRO_CORPORA.held.seed, MICRO_CORPORA.held.sentences);
  const out: Prediction[] = [];
  const len = CFG.ctx + 1;
  for (let i = 0; i + len <= text.tokens.length; i += len) {
    const w = text.tokens.slice(i, i + len);
    const tr = forward(CFG, params, w.slice(0, CFG.ctx));
    for (let t = 0; t < CFG.ctx; t++) {
      const g = topOf(tr.logits.subarray(t * V, (t + 1) * V), 1)[0];
      out.push({ conf: g.p, ok: g.id === w[t + 1] });
    }
  }
  held = out;
  return out;
}

export type CalibrationBin = { lo: number; hi: number; n: number; confidence: number; accuracy: number };

/** Predictions grouped into `bins` equal-width confidence bins, plus the expected calibration error over all of them. */
export function calibrationBins(preds: readonly Prediction[], bins: number): { rows: CalibrationBin[]; ece: number; total: number } {
  const rows: CalibrationBin[] = Array.from({ length: bins }, (_, b) => ({ lo: b / bins, hi: (b + 1) / bins, n: 0, confidence: 0, accuracy: 0 }));
  for (const p of preds) {
    const r = rows[Math.min(bins - 1, Math.floor(p.conf * bins))];
    r.n++;
    r.confidence += p.conf;
    if (p.ok) r.accuracy++;
  }
  let ece = 0;
  for (const r of rows) {
    if (!r.n) continue;
    r.confidence /= r.n;
    r.accuracy /= r.n;
    ece += (r.n / preds.length) * Math.abs(r.confidence - r.accuracy);
  }
  return { rows, ece, total: preds.length };
}

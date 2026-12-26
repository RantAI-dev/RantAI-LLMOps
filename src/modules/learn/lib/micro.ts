/**
 * A small transformer written from scratch for the course: forward pass, backward pass and AdamW, so that the figures of
 * track C can show a real, trained model and the trainer script can reproduce it from a seed.
 *
 * Architecture (the class that the lessons of track C describe): token embedding, then `layers` blocks of
 *   x = x + Attention(RMSNorm(x))        multi-head, causal, rotary position embedding on queries and keys
 *   x = x + SwiGLU(RMSNorm(x))           down( silu(gate(x)) * up(x) )
 * then a final RMSNorm and a head that is the embedding matrix used backwards (tied).
 *
 * Numbers: parameters are Float32Array, every activation and gradient is Float64Array, so that the finite-difference
 * tests can check the backward pass tightly. Matrices are stored row-major as [input][output].
 *
 * This file has no imports on purpose: scripts/learn/train-micro.mts loads it straight from Node.
 */

export type MicroConfig = {
  vocab: number;
  dim: number;
  layers: number;
  heads: number;
  ffn: number;
  /** Longest sequence the model reads. */
  ctx: number;
  /** Base of the rotary frequencies. */
  theta: number;
  eps: number;
};

/** The model of the course: 22,048 parameters. */
export const MICRO_CONFIG: MicroConfig = { vocab: 44, dim: 32, layers: 2, heads: 4, ffn: 64, ctx: 32, theta: 10000, eps: 1e-5 };

export type LayerParams = {
  attnNorm: Float32Array;
  wq: Float32Array;
  wk: Float32Array;
  wv: Float32Array;
  wo: Float32Array;
  mlpNorm: Float32Array;
  wGate: Float32Array;
  wUp: Float32Array;
  wDown: Float32Array;
};
export type MicroParams = { emb: Float32Array; layers: LayerParams[]; finalNorm: Float32Array };
export type MicroGrads = { emb: Float64Array; layers: Record<keyof LayerParams, Float64Array>[]; finalNorm: Float64Array };

const LAYER_KEYS: (keyof LayerParams)[] = ["attnNorm", "wq", "wk", "wv", "wo", "mlpNorm", "wGate", "wUp", "wDown"];
const isNorm = (k: string) => k === "attnNorm" || k === "mlpNorm" || k === "finalNorm";

/** Every parameter array with a name and whether weight decay applies to it (matrices yes; norms and embedding no). */
export function paramList(p: MicroParams): { name: string; array: Float32Array; decay: boolean }[] {
  const out = [{ name: "emb", array: p.emb, decay: false }];
  p.layers.forEach((l, i) => LAYER_KEYS.forEach((k) => out.push({ name: `layers.${i}.${k}`, array: l[k], decay: !isNorm(k) })));
  out.push({ name: "finalNorm", array: p.finalNorm, decay: false });
  return out;
}
function gradList(g: MicroGrads): Float64Array[] {
  return [g.emb, ...g.layers.flatMap((l) => LAYER_KEYS.map((k) => l[k])), g.finalNorm];
}

/** Parameter count from the config alone (embedding counted once: the head is tied to it). */
export function microParamCount(cfg: MicroConfig): number {
  const { vocab: V, dim: D, layers: L, ffn: F } = cfg;
  return V * D + L * (D + 4 * D * D + D + 3 * D * F) + D;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded initial weights: normal with a spread of 1/sqrt(inputs), residual outputs scaled down by sqrt(2 layers), norms at 1. */
export function initParams(cfg: MicroConfig, seed: number): MicroParams {
  const r = mulberry(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const mat = (n: number, std: number) => Float32Array.from({ length: n }, () => std * normal());
  const ones = (n: number) => new Float32Array(n).fill(1);
  const { vocab: V, dim: D, layers: L, ffn: F } = cfg;
  const resid = 1 / Math.sqrt(2 * L);
  return {
    emb: mat(V * D, 0.15),
    layers: Array.from({ length: L }, () => ({
      attnNorm: ones(D),
      wq: mat(D * D, 1 / Math.sqrt(D)),
      wk: mat(D * D, 1 / Math.sqrt(D)),
      wv: mat(D * D, 1 / Math.sqrt(D)),
      wo: mat(D * D, resid / Math.sqrt(D)),
      mlpNorm: ones(D),
      wGate: mat(D * F, 1 / Math.sqrt(D)),
      wUp: mat(D * F, 1 / Math.sqrt(D)),
      wDown: mat(F * D, resid / Math.sqrt(F)),
    })),
    finalNorm: ones(D),
  };
}

export function zeroGrads(p: MicroParams): MicroGrads {
  const z = (a: Float32Array) => new Float64Array(a.length);
  return {
    emb: z(p.emb),
    layers: p.layers.map((l) => Object.fromEntries(LAYER_KEYS.map((k) => [k, z(l[k])])) as Record<keyof LayerParams, Float64Array>),
    finalNorm: z(p.finalNorm),
  };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Rotary position embedding                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const ropeTables = new Map<string, { cos: Float64Array; sin: Float64Array }>();
/** cos and sin of position * theta^(-2j/headDim) for every position and rotation pair j, as [position][pair]. */
export function ropeTable(cfg: MicroConfig): { cos: Float64Array; sin: Float64Array } {
  const key = `${cfg.ctx}/${cfg.dim / cfg.heads}/${cfg.theta}`;
  let t = ropeTables.get(key);
  if (!t) {
    const half = cfg.dim / cfg.heads / 2;
    const cos = new Float64Array(cfg.ctx * half);
    const sin = new Float64Array(cfg.ctx * half);
    for (let pos = 0; pos < cfg.ctx; pos++)
      for (let j = 0; j < half; j++) {
        const angle = pos * Math.pow(cfg.theta, (-2 * j) / (cfg.dim / cfg.heads));
        cos[pos * half + j] = Math.cos(angle);
        sin[pos * half + j] = Math.sin(angle);
      }
    t = { cos, sin };
    ropeTables.set(key, t);
  }
  return t;
}

/** Rotates each head of `x` (T x dim) in place; the pair (j, j + headDim/2) turns by position * frequency j. `sign` -1 undoes it. */
function rope(cfg: MicroConfig, x: Float64Array, T: number, sign: 1 | -1): void {
  const hd = cfg.dim / cfg.heads;
  const half = hd / 2;
  const { cos, sin } = ropeTable(cfg);
  for (let t = 0; t < T; t++)
    for (let h = 0; h < cfg.heads; h++) {
      const base = t * cfg.dim + h * hd;
      for (let j = 0; j < half; j++) {
        const c = cos[t * half + j];
        const s = sign * sin[t * half + j];
        const a = x[base + j];
        const b = x[base + j + half];
        x[base + j] = a * c - b * s;
        x[base + j + half] = a * s + b * c;
      }
    }
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Small linear algebra on flat row-major arrays                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

/** out (T x O) = a (T x I) times w (I x O). */
function matmul(out: Float64Array, a: Float64Array, w: Float32Array, T: number, I: number, O: number): void {
  out.fill(0, 0, T * O);
  for (let t = 0; t < T; t++) {
    const ro = t * O;
    for (let i = 0; i < I; i++) {
      const v = a[t * I + i];
      const rw = i * O;
      for (let o = 0; o < O; o++) out[ro + o] += v * w[rw + o];
    }
  }
}
/** dA (T x I) += dOut (T x O) times w transposed. */
function matmulBackInput(dA: Float64Array, dOut: Float64Array, w: Float32Array, T: number, I: number, O: number): void {
  for (let t = 0; t < T; t++)
    for (let i = 0; i < I; i++) {
      let s = 0;
      const rw = i * O;
      const ro = t * O;
      for (let o = 0; o < O; o++) s += dOut[ro + o] * w[rw + o];
      dA[t * I + i] += s;
    }
}
/** dW (I x O) += a transposed (I x T) times dOut (T x O). */
function matmulBackWeight(dW: Float64Array, a: Float64Array, dOut: Float64Array, T: number, I: number, O: number): void {
  for (let t = 0; t < T; t++)
    for (let i = 0; i < I; i++) {
      const v = a[t * I + i];
      const rw = i * O;
      const ro = t * O;
      for (let o = 0; o < O; o++) dW[rw + o] += v * dOut[ro + o];
    }
}

/** y = x * r * g with r = 1 / sqrt(mean(x^2) + eps), row by row. `r` receives the per-row scale. */
function rmsnorm(y: Float64Array, r: Float64Array, x: Float64Array, g: Float32Array, T: number, D: number, eps: number): void {
  for (let t = 0; t < T; t++) {
    let s = 0;
    for (let d = 0; d < D; d++) s += x[t * D + d] * x[t * D + d];
    const rt = 1 / Math.sqrt(s / D + eps);
    r[t] = rt;
    for (let d = 0; d < D; d++) y[t * D + d] = x[t * D + d] * rt * g[d];
  }
}
/** Adds the gradient of rmsnorm to dx and dg, given dy. */
function rmsnormBack(dx: Float64Array, dg: Float64Array, dy: Float64Array, x: Float64Array, r: Float64Array, g: Float32Array, T: number, D: number): void {
  for (let t = 0; t < T; t++) {
    const rt = r[t];
    let dot = 0;
    for (let d = 0; d < D; d++) dot += g[d] * dy[t * D + d] * x[t * D + d];
    const k = (rt * rt * rt * dot) / D;
    for (let d = 0; d < D; d++) {
      const u = g[d] * dy[t * D + d];
      dx[t * D + d] += rt * u - x[t * D + d] * k;
      dg[d] += dy[t * D + d] * x[t * D + d] * rt;
    }
  }
}

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

/* ------------------------------------------------------------------------------------------------------------------ */
/* Forward                                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

export type LayerTrace = {
  /** Residual stream entering the block. */
  xin: Float64Array;
  r1: Float64Array;
  /** Normalised input of attention. */
  n1: Float64Array;
  /** Queries and keys after the rotary rotation; values as projected. T x dim, head h at columns h*headDim.. */
  q: Float64Array;
  k: Float64Array;
  v: Float64Array;
  /** Attention weights, [head][query][key]; the upper triangle is zero. */
  att: Float64Array;
  /** Weighted values per head, concatenated (T x dim), before the output projection. */
  ctx: Float64Array;
  /** What attention writes into the residual stream (after the output projection). */
  attnOut: Float64Array;
  /** Residual stream after the attention half. */
  x1: Float64Array;
  r2: Float64Array;
  n2: Float64Array;
  /** Gate before silu, up, and the product silu(gate) * up (T x ffn). */
  gate: Float64Array;
  up: Float64Array;
  act: Float64Array;
  /** What the MLP writes into the residual stream. */
  mlpOut: Float64Array;
  /** Residual stream leaving the block. */
  x2: Float64Array;
};
export type Trace = {
  T: number;
  tokens: Int32Array;
  /** Embedding of each token (the residual stream before any block). */
  x0: Float64Array;
  layers: LayerTrace[];
  rf: Float64Array;
  nf: Float64Array;
  logits: Float64Array;
};

export type ForwardOptions = {
  /** Heads whose output is set to zero (for ablation), as [layer, head] pairs. */
  ablate?: readonly (readonly [number, number])[];
  /**
   * Called with the residual stream (T x dim, a private copy) on its way into block `stage` (0 = the embeddings, `layers` = what
   * the final normalisation reads). The hook may change it in place: that is how a vector is added to the stream (lesson F3) or
   * a state is swapped for another run's (patching). The trace then holds the edited stream as the next block's input.
   */
  hook?: (stage: number, x: Float64Array, T: number) => void;
  /**
   * Called with what attention or the MLP of block `layer` writes (T x dim, before it is added to the stream); may change it in
   * place. Together with `hook` this is the place activation patching copies from another run (lesson W3).
   */
  sublayer?: (site: "attn" | "mlp", layer: number, out: Float64Array, T: number) => void;
};

/** Runs the model on `tokens` (at most cfg.ctx of them) and keeps everything computed on the way. */
export function forward(cfg: MicroConfig, p: MicroParams, tokens: ArrayLike<number>, opts: ForwardOptions = {}): Trace {
  const T = tokens.length;
  if (T > cfg.ctx) throw new Error(`sequence of ${T} tokens is longer than the context of ${cfg.ctx}`);
  const { vocab: V, dim: D, heads: H, ffn: F } = cfg;
  const hd = D / H;
  const scale = 1 / Math.sqrt(hd);
  const tok = Int32Array.from(tokens as ArrayLike<number>);
  const x0 = new Float64Array(T * D);
  for (let t = 0; t < T; t++) for (let d = 0; d < D; d++) x0[t * D + d] = p.emb[tok[t] * D + d];

  let x = x0;
  const layers: LayerTrace[] = [];
  for (let l = 0; l < cfg.layers; l++) {
    if (opts.hook) {
      x = Float64Array.from(x);
      opts.hook(l, x, T);
    }
    const w = p.layers[l];
    const n1 = new Float64Array(T * D);
    const r1 = new Float64Array(T);
    rmsnorm(n1, r1, x, w.attnNorm, T, D, cfg.eps);
    const q = new Float64Array(T * D);
    const k = new Float64Array(T * D);
    const v = new Float64Array(T * D);
    matmul(q, n1, w.wq, T, D, D);
    matmul(k, n1, w.wk, T, D, D);
    matmul(v, n1, w.wv, T, D, D);
    rope(cfg, q, T, 1);
    rope(cfg, k, T, 1);

    const att = new Float64Array(H * T * T);
    const ctx = new Float64Array(T * D);
    for (let h = 0; h < H; h++) {
      const ablated = opts.ablate?.some(([al, ah]) => al === l && ah === h) ?? false;
      for (let t = 0; t < T; t++) {
        const row = (h * T + t) * T;
        let max = -Infinity;
        for (let s = 0; s <= t; s++) {
          let dot = 0;
          for (let d = 0; d < hd; d++) dot += q[t * D + h * hd + d] * k[s * D + h * hd + d];
          att[row + s] = dot * scale;
          if (att[row + s] > max) max = att[row + s];
        }
        let sum = 0;
        for (let s = 0; s <= t; s++) {
          att[row + s] = Math.exp(att[row + s] - max);
          sum += att[row + s];
        }
        for (let s = 0; s <= t; s++) att[row + s] /= sum;
        if (ablated) continue;
        for (let s = 0; s <= t; s++) {
          const a = att[row + s];
          for (let d = 0; d < hd; d++) ctx[t * D + h * hd + d] += a * v[s * D + h * hd + d];
        }
      }
    }
    const attnOut = new Float64Array(T * D);
    matmul(attnOut, ctx, w.wo, T, D, D);
    opts.sublayer?.("attn", l, attnOut, T);
    const x1 = new Float64Array(T * D);
    for (let i = 0; i < T * D; i++) x1[i] = x[i] + attnOut[i];

    const n2 = new Float64Array(T * D);
    const r2 = new Float64Array(T);
    rmsnorm(n2, r2, x1, w.mlpNorm, T, D, cfg.eps);
    const gate = new Float64Array(T * F);
    const up = new Float64Array(T * F);
    matmul(gate, n2, w.wGate, T, D, F);
    matmul(up, n2, w.wUp, T, D, F);
    const act = new Float64Array(T * F);
    for (let i = 0; i < T * F; i++) act[i] = gate[i] * sigmoid(gate[i]) * up[i];
    const mlpOut = new Float64Array(T * D);
    matmul(mlpOut, act, w.wDown, T, F, D);
    opts.sublayer?.("mlp", l, mlpOut, T);
    const x2 = new Float64Array(T * D);
    for (let i = 0; i < T * D; i++) x2[i] = x1[i] + mlpOut[i];

    layers.push({ xin: x, r1, n1, q, k, v, att, ctx, attnOut, x1, r2, n2, gate, up, act, mlpOut, x2 });
    x = x2;
  }

  if (opts.hook) {
    x = Float64Array.from(x);
    opts.hook(cfg.layers, x, T);
  }
  const nf = new Float64Array(T * D);
  const rf = new Float64Array(T);
  rmsnorm(nf, rf, x, p.finalNorm, T, D, cfg.eps);
  const logits = new Float64Array(T * V);
  for (let t = 0; t < T; t++)
    for (let vv = 0; vv < V; vv++) {
      let s = 0;
      for (let d = 0; d < D; d++) s += nf[t * D + d] * p.emb[vv * D + d];
      logits[t * V + vv] = s;
    }
  return { T, tokens: tok, x0, layers, rf, nf, logits };
}

/** Softmax of one row of logits, in place into a new array. */
export function softmaxRow(logits: ArrayLike<number>, offset = 0, n = logits.length - offset): Float64Array {
  const out = new Float64Array(n);
  let max = -Infinity;
  for (let i = 0; i < n; i++) if (logits[offset + i] > max) max = logits[offset + i];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.exp(logits[offset + i] - max);
    sum += out[i];
  }
  for (let i = 0; i < n; i++) out[i] /= sum;
  return out;
}

/** The model's logits for the token after the last one in `tokens` (only the last `ctx` tokens are used). */
export function nextLogits(cfg: MicroConfig, p: MicroParams, tokens: ArrayLike<number>, opts?: ForwardOptions): Float64Array {
  const arr = Array.from(tokens as ArrayLike<number>);
  const window = arr.slice(Math.max(0, arr.length - cfg.ctx));
  const tr = forward(cfg, p, window, opts);
  return tr.logits.slice((tr.T - 1) * cfg.vocab, tr.T * cfg.vocab);
}

/** Mean cross-entropy (in nats) of the model's predictions `targets[t]` at every position; targets of -1 are skipped. */
export function loss(cfg: MicroConfig, p: MicroParams, tokens: ArrayLike<number>, targets: ArrayLike<number>, opts?: ForwardOptions): number {
  const tr = forward(cfg, p, tokens, opts);
  return lossOfTrace(cfg, tr, targets).loss;
}
function lossOfTrace(cfg: MicroConfig, tr: Trace, targets: ArrayLike<number>, soft?: ArrayLike<number>): { loss: number; n: number } {
  const V = cfg.vocab;
  let total = 0;
  let n = 0;
  for (let t = 0; t < tr.T; t++) {
    const y = targets[t];
    if (y < 0) continue;
    const pr = softmaxRow(tr.logits, t * V, V);
    if (soft) for (let v = 0; v < V; v++) total -= soft[t * V + v] * Math.log(Math.max(pr[v], 1e-300));
    else total -= Math.log(Math.max(pr[y], 1e-300));
    n++;
  }
  return { loss: n ? total / n : 0, n };
}

/**
 * The teacher's distribution over the next word at every position of `tokens`, softened by dividing its scores by
 * `temperature` first (lesson D8). Rows of `vocab` numbers, T rows; pass it to `lossAndGrad` as `soft`.
 */
export function softTargets(cfg: MicroConfig, p: MicroParams, tokens: ArrayLike<number>, temperature: number): Float64Array {
  const tr = forward(cfg, p, tokens);
  const V = cfg.vocab;
  const out = new Float64Array(tr.T * V);
  const scaled = new Float64Array(V);
  for (let t = 0; t < tr.T; t++) {
    for (let v = 0; v < V; v++) scaled[v] = tr.logits[t * V + v] / temperature;
    out.set(softmaxRow(scaled), t * V);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Backward                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * Cross-entropy loss of one sequence and its gradient, which is added into `grads` after multiplying by `weight` (use
 * 1 / batch size to average a batch). Positions whose target is -1 are skipped. With `soft` (T rows of `vocab` numbers,
 * see `softTargets`) the loss is the cross-entropy against that distribution instead of against the one true word; the
 * gradient at the scores is then p minus the distribution, the same expression as p minus a one-hot vector.
 */
export function lossAndGrad(cfg: MicroConfig, p: MicroParams, grads: MicroGrads, tokens: ArrayLike<number>, targets: ArrayLike<number>, weight = 1, soft?: ArrayLike<number>): number {
  const tr = forward(cfg, p, tokens);
  const { vocab: V, dim: D, heads: H, ffn: F } = cfg;
  const T = tr.T;
  const hd = D / H;
  const scale = 1 / Math.sqrt(hd);
  const { loss: lossValue, n } = lossOfTrace(cfg, tr, targets, soft);
  if (n === 0) return 0;

  // Gradient of the mean loss with respect to the logits.
  const dlogits = new Float64Array(T * V);
  for (let t = 0; t < T; t++) {
    const y = targets[t];
    if (y < 0) continue;
    const pr = softmaxRow(tr.logits, t * V, V);
    for (let vv = 0; vv < V; vv++) dlogits[t * V + vv] = (pr[vv] - (soft ? soft[t * V + vv] : vv === y ? 1 : 0)) / n;
  }

  // Tied head: logits = nf * emb^T.
  const dnf = new Float64Array(T * D);
  for (let t = 0; t < T; t++)
    for (let vv = 0; vv < V; vv++) {
      const g = dlogits[t * V + vv];
      if (g === 0) continue;
      for (let d = 0; d < D; d++) {
        dnf[t * D + d] += g * p.emb[vv * D + d];
        grads.emb[vv * D + d] += weight * g * tr.nf[t * D + d];
      }
    }
  const xLast = cfg.layers ? tr.layers[cfg.layers - 1].x2 : tr.x0;
  let dx = new Float64Array(T * D);
  const dgFinal = new Float64Array(D);
  rmsnormBack(dx, dgFinal, dnf, xLast, tr.rf, p.finalNorm, T, D);
  for (let d = 0; d < D; d++) grads.finalNorm[d] += weight * dgFinal[d];

  for (let l = cfg.layers - 1; l >= 0; l--) {
    const w = p.layers[l];
    const c = tr.layers[l];
    const gl = grads.layers[l];
    const addInto = (dst: Float64Array, src: Float64Array) => {
      for (let i = 0; i < dst.length; i++) dst[i] += weight * src[i];
    };

    // x2 = x1 + act * wDown
    const dact = new Float64Array(T * F);
    matmulBackInput(dact, dx, w.wDown, T, F, D);
    const tmpDown = new Float64Array(F * D);
    matmulBackWeight(tmpDown, c.act, dx, T, F, D);
    addInto(gl.wDown, tmpDown);
    const dgate = new Float64Array(T * F);
    const dup = new Float64Array(T * F);
    for (let i = 0; i < T * F; i++) {
      const s = sigmoid(c.gate[i]);
      const silu = c.gate[i] * s;
      dup[i] = dact[i] * silu;
      dgate[i] = dact[i] * c.up[i] * (s + c.gate[i] * s * (1 - s));
    }
    const dn2 = new Float64Array(T * D);
    matmulBackInput(dn2, dgate, w.wGate, T, D, F);
    matmulBackInput(dn2, dup, w.wUp, T, D, F);
    const tmpGate = new Float64Array(D * F);
    matmulBackWeight(tmpGate, c.n2, dgate, T, D, F);
    addInto(gl.wGate, tmpGate);
    const tmpUp = new Float64Array(D * F);
    matmulBackWeight(tmpUp, c.n2, dup, T, D, F);
    addInto(gl.wUp, tmpUp);
    const dx1 = Float64Array.from(dx);
    const dg2 = new Float64Array(D);
    rmsnormBack(dx1, dg2, dn2, c.x1, c.r2, w.mlpNorm, T, D);
    addInto(gl.mlpNorm, dg2);

    // x1 = xin + ctx * wo
    const dctx = new Float64Array(T * D);
    matmulBackInput(dctx, dx1, w.wo, T, D, D);
    const tmpO = new Float64Array(D * D);
    matmulBackWeight(tmpO, c.ctx, dx1, T, D, D);
    addInto(gl.wo, tmpO);

    // Attention.
    const dq = new Float64Array(T * D);
    const dk = new Float64Array(T * D);
    const dv = new Float64Array(T * D);
    const dp = new Float64Array(T);
    for (let h = 0; h < H; h++)
      for (let t = 0; t < T; t++) {
        const row = (h * T + t) * T;
        let dot = 0;
        for (let s = 0; s <= t; s++) {
          let a = 0;
          for (let d = 0; d < hd; d++) {
            a += dctx[t * D + h * hd + d] * c.v[s * D + h * hd + d];
            dv[s * D + h * hd + d] += c.att[row + s] * dctx[t * D + h * hd + d];
          }
          dp[s] = a;
          dot += c.att[row + s] * a;
        }
        for (let s = 0; s <= t; s++) {
          const ds = c.att[row + s] * (dp[s] - dot) * scale;
          for (let d = 0; d < hd; d++) {
            dq[t * D + h * hd + d] += ds * c.k[s * D + h * hd + d];
            dk[s * D + h * hd + d] += ds * c.q[t * D + h * hd + d];
          }
        }
      }
    rope(cfg, dq, T, -1);
    rope(cfg, dk, T, -1);
    const dn1 = new Float64Array(T * D);
    matmulBackInput(dn1, dq, w.wq, T, D, D);
    matmulBackInput(dn1, dk, w.wk, T, D, D);
    matmulBackInput(dn1, dv, w.wv, T, D, D);
    const tmpQ = new Float64Array(D * D);
    matmulBackWeight(tmpQ, c.n1, dq, T, D, D);
    addInto(gl.wq, tmpQ);
    tmpQ.fill(0);
    matmulBackWeight(tmpQ, c.n1, dk, T, D, D);
    addInto(gl.wk, tmpQ);
    tmpQ.fill(0);
    matmulBackWeight(tmpQ, c.n1, dv, T, D, D);
    addInto(gl.wv, tmpQ);
    const dxin = Float64Array.from(dx1);
    const dg1 = new Float64Array(D);
    rmsnormBack(dxin, dg1, dn1, c.xin, c.r1, w.attnNorm, T, D);
    addInto(gl.attnNorm, dg1);
    dx = dxin;
  }

  // Embedding lookup.
  for (let t = 0; t < T; t++) for (let d = 0; d < D; d++) grads.emb[tr.tokens[t] * D + d] += weight * dx[t * D + d];
  return lossValue;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* AdamW                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

export type AdamWOptions = { beta1: number; beta2: number; eps: number; weightDecay: number };
export const ADAMW_DEFAULTS: AdamWOptions = { beta1: 0.9, beta2: 0.95, eps: 1e-8, weightDecay: 0.01 };

/** AdamW with decoupled weight decay on the matrices, and bias-corrected moments. */
export class AdamW {
  private m: Float64Array[];
  private v: Float64Array[];
  private t = 0;
  private params: MicroParams;
  private opts: AdamWOptions;
  constructor(params: MicroParams, opts: AdamWOptions = ADAMW_DEFAULTS) {
    this.params = params;
    this.opts = opts;
    const list = paramList(params);
    this.m = list.map((e) => new Float64Array(e.array.length));
    this.v = list.map((e) => new Float64Array(e.array.length));
  }
  /** One update with learning rate `lr`; returns the gradient norm before clipping. `clip` of 0 means no clipping. */
  step(grads: MicroGrads, lr: number, clip = 0): number {
    const list = paramList(this.params);
    const gl = gradList(grads);
    let sq = 0;
    for (const g of gl) for (let i = 0; i < g.length; i++) sq += g[i] * g[i];
    const norm = Math.sqrt(sq);
    const k = clip > 0 && norm > clip ? clip / norm : 1;
    this.t++;
    const { beta1, beta2, eps, weightDecay } = this.opts;
    const c1 = 1 - Math.pow(beta1, this.t);
    const c2 = 1 - Math.pow(beta2, this.t);
    list.forEach((e, j) => {
      const g = gl[j];
      const m = this.m[j];
      const v = this.v[j];
      const a = e.array;
      for (let i = 0; i < a.length; i++) {
        const gi = g[i] * k;
        m[i] = beta1 * m[i] + (1 - beta1) * gi;
        v[i] = beta2 * v[i] + (1 - beta2) * gi * gi;
        let u = m[i] / c1 / (Math.sqrt(v[i] / c2) + eps);
        if (e.decay) u += weightDecay * a[i];
        a[i] -= lr * u;
      }
    });
    return norm;
  }
}

/** Linear warm-up, then cosine decay to `floor` of the peak. */
export function lrAt(step: number, total: number, peak: number, warmup: number, floor = 0.1): number {
  if (step < warmup) return (peak * (step + 1)) / warmup;
  const f = (step - warmup) / Math.max(1, total - warmup);
  return peak * (floor + (1 - floor) * 0.5 * (1 + Math.cos(Math.PI * Math.min(1, f))));
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Probing a trained model                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/** The attention weights of one head as rows of a T x T matrix. */
export function attentionRows(tr: Trace, layer: number, head: number): Float64Array[] {
  const a = tr.layers[layer].att;
  return Array.from({ length: tr.T }, (_, t) => a.slice((head * tr.T + t) * tr.T, (head * tr.T + t + 1) * tr.T));
}

export type HeadScore = {
  layer: number;
  head: number;
  /** Mean weight on the previous position, over every position after the first. */
  previousToken: number;
  /** Mean weight on the token that followed the latest earlier occurrence of the current token, where there is one. */
  induction: number;
  /** Mean weight on the first position. */
  firstToken: number;
};

/** Scores every head on the given sequences (each at most cfg.ctx long) with three simple, model-independent definitions. */
export function headScores(cfg: MicroConfig, p: MicroParams, sequences: ArrayLike<number>[]): HeadScore[] {
  const acc = Array.from({ length: cfg.layers * cfg.heads }, () => ({ prev: 0, nPrev: 0, ind: 0, nInd: 0, first: 0, nFirst: 0 }));
  for (const seq of sequences) {
    const tr = forward(cfg, p, seq);
    const T = tr.T;
    for (let l = 0; l < cfg.layers; l++)
      for (let h = 0; h < cfg.heads; h++) {
        const a = acc[l * cfg.heads + h];
        const att = tr.layers[l].att;
        for (let t = 0; t < T; t++) {
          const row = (h * T + t) * T;
          if (t >= 1) {
            a.prev += att[row + t - 1];
            a.nPrev++;
          }
          a.first += att[row];
          a.nFirst++;
          let s = t - 1;
          while (s >= 0 && tr.tokens[s] !== tr.tokens[t]) s--;
          if (s >= 0 && s + 1 < t) {
            a.ind += att[row + s + 1];
            a.nInd++;
          }
        }
      }
  }
  return acc.map((a, i) => ({
    layer: Math.floor(i / cfg.heads),
    head: i % cfg.heads,
    previousToken: a.nPrev ? a.prev / a.nPrev : 0,
    induction: a.nInd ? a.ind / a.nInd : 0,
    firstToken: a.nFirst ? a.first / a.nFirst : 0,
  }));
}

/** Fraction of positions in `positions` of `tokens` where the model's top prediction equals the real next token. */
export function accuracyAt(cfg: MicroConfig, p: MicroParams, tokens: ArrayLike<number>, positions: number[], opts?: ForwardOptions): number {
  if (positions.length === 0) return 0;
  const tr = forward(cfg, p, Array.from(tokens as ArrayLike<number>).slice(0, cfg.ctx), opts);
  let ok = 0;
  for (const t of positions) {
    let best = 0;
    for (let v = 1; v < cfg.vocab; v++) if (tr.logits[t * cfg.vocab + v] > tr.logits[t * cfg.vocab + best]) best = v;
    if (best === tokens[t + 1]) ok++;
  }
  return ok / positions.length;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Saving and loading                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------------ */

export type SerializedParams = { emb: number[]; layers: Record<keyof LayerParams, number[]>[]; finalNorm: number[] };

/** Plain arrays of numbers, each rounded to `digits` significant digits so the JSON stays small. */
export function serializeParams(p: MicroParams, digits = 4): SerializedParams {
  const round = (a: Float32Array) => Array.from(a, (x) => Number(x.toPrecision(digits)));
  return {
    emb: round(p.emb),
    layers: p.layers.map((l) => Object.fromEntries(LAYER_KEYS.map((k) => [k, round(l[k])])) as Record<keyof LayerParams, number[]>),
    finalNorm: round(p.finalNorm),
  };
}

export function deserializeParams(s: SerializedParams): MicroParams {
  return {
    emb: Float32Array.from(s.emb),
    layers: s.layers.map((l) => Object.fromEntries(LAYER_KEYS.map((k) => [k, Float32Array.from(l[k])])) as LayerParams),
    finalNorm: Float32Array.from(s.finalNorm),
  };
}

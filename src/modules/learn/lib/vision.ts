import { makeRng } from "@/modules/learn/lib/rng";

/** The arithmetic behind the vision lessons M1 to M4: convolution, receptive fields, patch tokens, the contrastive loss and the bill for an image. */

// ---------------------------------------------------------------------------------------------------------------
// M1: convolution
// ---------------------------------------------------------------------------------------------------------------

export const IMG = 28;

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** A 28×28 image, the size of an MNIST digit: a ring, a filled square, a 7 and a faint stroke. Each pixel is the share of a 4×4 grid of sub-samples that land on ink. */
export function makeImage(): Float32Array {
  const ink = (x: number, y: number) => {
    if (Math.abs(Math.hypot(x - 8.5, y - 9) - 5) < 1.1) return 1;
    if (x >= 16 && x <= 24.5 && y >= 3.5 && y <= 11.5) return 1;
    if (y >= 15.5 && y <= 17.6 && x >= 14 && x <= 25) return 1;
    if (segDist(x, y, 24, 16.8, 18, 26) < 1.1) return 1;
    if (segDist(x, y, 3, 25, 10, 18) < 0.9) return 0.55;
    return 0;
  };
  const a = new Float32Array(IMG * IMG);
  const S = 4;
  for (let i = 0; i < IMG; i++)
    for (let j = 0; j < IMG; j++) {
      let s = 0;
      for (let u = 0; u < S; u++) for (let v = 0; v < S; v++) s += ink(j + (v + 0.5) / S, i + (u + 0.5) / S);
      a[i * IMG + j] = s / (S * S);
    }
  return a;
}

/** A Gabor-shaped diagonal edge detector: the shape first-layer filters of a trained CNN take, normalised to a largest weight of 1. */
function gaborKernel(): number[] {
  const k: number[] = [];
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) k.push(Math.exp(-(x * x + y * y) / 2) * Math.sin((1.3 * (x + y)) / Math.SQRT2));
  const m = Math.max(...k.map(Math.abs));
  return k.map((v) => Math.round((100 * v) / m) / 100);
}

export type KernelId = "sobelx" | "sobely" | "blur" | "sharpen" | "gabor";
export const KERNELS: Record<KernelId, { name: string; k: number[] }> = {
  sobelx: { name: "vertical edges (Sobel)", k: [-1, 0, 1, -2, 0, 2, -1, 0, 1] },
  sobely: { name: "horizontal edges (Sobel)", k: [-1, -2, -1, 0, 0, 0, 1, 2, 1] },
  blur: { name: "blur (Gaussian)", k: [1, 2, 1, 2, 4, 2, 1, 2, 1].map((v) => v / 16) },
  sharpen: { name: "sharpen", k: [0, -1, 0, -1, 5, -1, 0, -1, 0] },
  gabor: { name: "learned-looking (diagonal Gabor)", k: gaborKernel() },
};

/** Side of a convolution's output: ⌊(n + 2p − k) / s⌋ + 1. */
export const convOut = (n: number, k: number, pad: number, stride: number): number => Math.floor((n + 2 * pad - k) / stride) + 1;

/** Cross-correlation of an n×n image with a 3×3 kernel, zero padding, a stride. `padded` is the input after padding. */
export function conv2d(img: ArrayLike<number>, n: number, k: readonly number[], stride: number, pad: number) {
  const P = n + 2 * pad;
  const padded = new Float32Array(P * P);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) padded[(i + pad) * P + j + pad] = img[i * n + j];
  const m = convOut(n, 3, pad, stride);
  const out = new Float32Array(m * m);
  for (let i = 0; i < m; i++)
    for (let j = 0; j < m; j++) {
      let s = 0;
      for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) s += padded[(i * stride + u) * P + j * stride + v] * k[u * 3 + v];
      out[i * m + j] = s;
    }
  return { padded, P, out, m };
}

/** Parameters of a convolutional layer: k²·C_in·C_out + C_out (the image size does not appear). */
export const convParams = (k: number, cin: number, cout: number): number => k * k * cin * cout + cout;

export type StackId = "c3" | "pool" | "c5" | "dil";
type LayerSpec = readonly [name: string, k: number, stride: number, dilation: number];
export const STACKS: Record<StackId, { name: string; layers: LayerSpec[] }> = {
  c3: { name: "four 3×3 convolutions", layers: [["conv 3", 3, 1, 1], ["conv 3", 3, 1, 1], ["conv 3", 3, 1, 1], ["conv 3", 3, 1, 1]] },
  pool: { name: "conv, pool, conv, pool, conv", layers: [["conv 3", 3, 1, 1], ["pool 2", 2, 2, 1], ["conv 3", 3, 1, 1], ["pool 2", 2, 2, 1], ["conv 3", 3, 1, 1]] },
  c5: { name: "two 5×5 convolutions", layers: [["conv 5", 5, 1, 1], ["conv 5", 5, 1, 1]] },
  dil: { name: "dilated 3×3: 1, 2, 4", layers: [["conv 3", 3, 1, 1], ["conv 3, d 2", 3, 1, 2], ["conv 3, d 4", 3, 1, 4]] },
};
export const STACK_LEN = 32;

export type StackRow = { name: string; len: number; start: number; jump: number; rf: number; isPool: boolean };

/** Lengths, unit centres, receptive fields (r_l = r_{l−1} + (k−1)·d·j_{l−1}) and the exact set of units feeding one unit at the top. */
export function traceStack(layers: readonly LayerSpec[]) {
  const rows: (StackRow & { k?: number; s?: number; d?: number })[] = [{ name: "input", len: STACK_LEN, start: 0.5, jump: 1, rf: 1, isPool: false }];
  for (const [name, k, s, d] of layers) {
    const p = rows[rows.length - 1];
    const isPool = s > 1;
    const len = isPool ? Math.floor(p.len / s) : p.len;
    const start = isPool ? p.start + ((k - 1) / 2) * p.jump : p.start;
    rows.push({ name, k, s, d, len, start, jump: p.jump * s, rf: p.rf + (k - 1) * d * p.jump, isPool });
  }
  const top = rows.length - 1;
  const sets: Set<number>[] = new Array(rows.length);
  sets[top] = new Set([Math.floor((rows[top].len - 1) / 2)]);
  const edges: [number, number][][] = rows.map(() => []);
  for (let l = top; l > 0; l--) {
    const r = rows[l];
    const below = new Set<number>();
    const padL = r.isPool ? 0 : (((r.k ?? 1) - 1) / 2) * (r.d ?? 1);
    for (const u of sets[l])
      for (let m = 0; m < (r.k ?? 1); m++) {
        const idx = u * (r.s ?? 1) - padL + m * (r.d ?? 1);
        if (idx >= 0 && idx < rows[l - 1].len) {
          below.add(idx);
          edges[l].push([u, idx]);
        }
      }
    sets[l - 1] = below;
  }
  return { rows, sets, edges };
}

/** Weights of the stack with 64 channels per layer, against one convolution with the same field. */
export function stackWeights(rows: readonly StackRow[], ch = 64): { stack: number; single: number; rf: number } {
  const convs = rows.slice(1).filter((r) => !r.isPool);
  const k = (r: StackRow) => (r as StackRow & { k?: number }).k ?? 1;
  const stack = convs.reduce((p, r) => p + k(r) * k(r) * ch * ch + ch, 0);
  const rf = rows[rows.length - 1].rf;
  return { stack, single: rf * rf * ch * ch + ch, rf };
}

// ---------------------------------------------------------------------------------------------------------------
// M2: vision transformers
// ---------------------------------------------------------------------------------------------------------------

export const D_VIT = 768;

/** Everything the figure prints for an R×R image cut into P×P patches at width d: tokens (patches + CLS), attention and the rest of a layer. */
export function vitCosts(R: number, P: number, d = D_VIT) {
  const n = Math.floor(R / P);
  const Np = n * n;
  const N = Np + 1;
  const len = P * P * 3;
  const attn = 4 * N * N * d;
  const lin = 24 * N * d * d;
  return { n, Np, N, len, attn, lin, share: attn / (attn + lin), dropped: R - n * P, embedWeights: len * d + d, scores: N * N, crossover: 6 * d };
}

// ---------------------------------------------------------------------------------------------------------------
// M3: contrastive pre-training (symmetric InfoNCE on unit vectors in the plane, parametrised by angle)
// ---------------------------------------------------------------------------------------------------------------

export type ClipEval = { loss: number; P: Float64Array; Q: Float64Array; G: Float64Array; cos: Float64Array; gphi: Float64Array; gpsi: Float64Array; acc: number };

/** Loss, the row softmax P, ∂L/∂logit for every cell, and the gradients on both sets of angles. */
export function clipLoss(phi: ArrayLike<number>, psi: ArrayLike<number>, tau: number): ClipEval {
  const N = phi.length;
  const NN = N * N;
  const Z = new Float64Array(NN);
  const P = new Float64Array(NN);
  const Q = new Float64Array(NN);
  const cos = new Float64Array(NN);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      cos[i * N + j] = Math.cos(phi[i] - psi[j]);
      Z[i * N + j] = cos[i * N + j] / tau;
    }
  let loss = 0;
  let acc = 0;
  for (let i = 0; i < N; i++) {
    let m = -Infinity;
    let am = 0;
    for (let j = 0; j < N; j++)
      if (Z[i * N + j] > m) {
        m = Z[i * N + j];
        am = j;
      }
    if (am === i) acc++;
    let s = 0;
    for (let j = 0; j < N; j++) {
      P[i * N + j] = Math.exp(Z[i * N + j] - m);
      s += P[i * N + j];
    }
    for (let j = 0; j < N; j++) P[i * N + j] /= s;
    loss -= Math.log(P[i * N + i]) / (2 * N);
  }
  for (let j = 0; j < N; j++) {
    let m = -Infinity;
    for (let i = 0; i < N; i++) m = Math.max(m, Z[i * N + j]);
    let s = 0;
    for (let i = 0; i < N; i++) {
      Q[i * N + j] = Math.exp(Z[i * N + j] - m);
      s += Q[i * N + j];
    }
    for (let i = 0; i < N; i++) Q[i * N + j] /= s;
    loss -= Math.log(Q[j * N + j]) / (2 * N);
  }
  const G = new Float64Array(NN);
  const gphi = new Float64Array(N);
  const gpsi = new Float64Array(N);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const g = (P[i * N + j] + Q[i * N + j] - (i === j ? 2 : 0)) / (2 * N);
      G[i * N + j] = g;
      const sn = Math.sin(phi[i] - psi[j]) / tau;
      gphi[i] -= g * sn;
      gpsi[j] += g * sn;
    }
  return { loss, P, Q, G, cos, gphi, gpsi, acc };
}

export type ClipState = { phi: Float64Array; psi: Float64Array; m: Float64Array; v: Float64Array; step: number; hist: [number, number][] };

/** A batch of N pairs at random angles; the history starts with the loss at step 0. */
export function clipInit(N: number, tau: number): ClipState {
  const r = makeRng(31 + N);
  const phi = Float64Array.from({ length: N }, () => r.next() * 2 * Math.PI);
  const psi = Float64Array.from({ length: N }, () => r.next() * 2 * Math.PI);
  return { phi, psi, m: new Float64Array(2 * N), v: new Float64Array(2 * N), step: 0, hist: [[0, clipLoss(phi, psi, tau).loss]] };
}

/** `k` Adam steps (lr 0.05) down the exact gradient. Returns a new state. */
export function clipTrain(s: ClipState, tau: number, k: number): ClipState {
  const N = s.phi.length;
  const phi = Float64Array.from(s.phi);
  const psi = Float64Array.from(s.psi);
  const m = Float64Array.from(s.m);
  const v = Float64Array.from(s.v);
  const hist = s.hist.slice();
  let step = s.step;
  const lr = 0.05;
  const b1 = 0.9;
  const b2 = 0.999;
  for (let it = 0; it < k; it++) {
    const r = clipLoss(phi, psi, tau);
    step++;
    for (let i = 0; i < 2 * N; i++) {
      const g = i < N ? r.gphi[i] : r.gpsi[i - N];
      m[i] = b1 * m[i] + (1 - b1) * g;
      v[i] = b2 * v[i] + (1 - b2) * g * g;
      const mh = m[i] / (1 - b1 ** step);
      const vh = v[i] / (1 - b2 ** step);
      const d = (lr * mh) / (Math.sqrt(vh) + 1e-8);
      if (i < N) phi[i] -= d;
      else psi[i - N] -= d;
    }
    hist.push([step, clipLoss(phi, psi, tau).loss]);
  }
  return { phi, psi, m, v, step, hist };
}

// ---------------------------------------------------------------------------------------------------------------
// M4: what an image costs a language model
// ---------------------------------------------------------------------------------------------------------------

export type LmId = "vic7" | "l8" | "l1";
/** Shapes of three language models (layers, KV heads, head width, model width, parameters). `unverified` figures are from memory. */
export const LMS: Record<LmId, { name: string; layers: number; kvh: number; hd: number; d: number; params: number }> = {
  vic7: { name: "Vicuna-7B (LLaVA-1.5 / NeXT)", layers: 32, kvh: 32, hd: 128, d: 4096, params: 6.74e9 },
  l8: { name: "Llama-3-8B shape (GQA)", layers: 32, kvh: 8, hd: 128, d: 4096, params: 8.03e9 },
  l1: { name: "Llama-3.2-1B shape", layers: 16, kvh: 8, hd: 64, d: 2048, params: 1.24e9 },
};
export const TILE = 336;
export const PATCH = 14;
export const VIT_PARAMS = 304e6;
export const VIT_TOKENS = 577;
export const VIT_W = 1024;

/** Image tokens for a square image of side `side`, LLaVA-style: one resized tile, or an any-resolution grid of tiles plus a thumbnail. */
export function vlmTokens(side: number, anyres: boolean, merge: number) {
  const perTile = (TILE / PATCH) ** 2 / (merge * merge);
  const g = Math.ceil(side / TILE);
  const tiles = anyres && g > 1 ? g * g + 1 : 1;
  return { perTile, g: anyres ? g : 1, tiles, tokens: tiles * perTile };
}

/** Bytes of KV cache per token: 2 · layers · KV heads · head width · bytes per element (f16 = 2, q8_0 = 34/32). */
export const kvBytesPerToken = (lm: { layers: number; kvh: number; hd: number }, kv: "f16" | "q8_0"): number => 2 * lm.layers * lm.kvh * lm.hd * (kv === "f16" ? 2 : 34 / 32);

/** Weights of the projector: two linear layers with biases, vision width → LM width → LM width. */
export const projectorParams = (vitWidth: number, lmWidth: number): number => vitWidth * lmWidth + lmWidth + lmWidth * lmWidth + lmWidth;

/** The full bill for one image. */
export function vlmBill(o: { side: number; anyres: boolean; merge: number; lm: LmId; ctx: number; kv: "f16" | "q8_0" }) {
  const lm = LMS[o.lm];
  const v = vlmTokens(o.side, o.anyres, o.merge);
  const kvTok = kvBytesPerToken(lm, o.kv);
  return {
    ...v,
    kvTok,
    kvImage: kvTok * v.tokens,
    kvCtx: kvTok * o.ctx,
    proj: projectorParams(VIT_W, lm.d),
    enc: v.tiles * 2 * VIT_PARAMS * VIT_TOKENS,
    prefill: 2 * lm.params * v.tokens,
    share: v.tokens / o.ctx,
  };
}

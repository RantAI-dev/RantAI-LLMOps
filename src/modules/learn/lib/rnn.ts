import { makeRng, type Rng } from "@/modules/learn/lib/rng";

/**
 * Small recurrent networks with their exact gradient through time, for lesson b5. A vanilla RNN (tanh or linear) and an LSTM
 * of the same width are run forward on seeded random inputs, and a unit gradient placed on the last hidden state is
 * carried back step by step. The norm of what arrives k steps earlier is the quantity the figure plots.
 */

const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
const matVec = (M: number[][], v: number[]) => M.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
const matTVec = (M: number[][], v: number[]) => M[0].map((_, j) => M.reduce((s, row, i) => s + row[j] * v[i], 0));
const randMat = (r: Rng, rows: number, cols: number, sd: number) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => r.normal() * sd));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Largest |eigenvalue| of a square matrix, from the long-run growth rate of repeated multiplication. */
export function spectralRadius(W: number[][], rounds = 400): number {
  const r = makeRng(5);
  let v = W.map(() => r.normal());
  let logSum = 0;
  let used = 0;
  for (let t = 0; t < rounds; t++) {
    v = matVec(W, v);
    const n = norm(v);
    v = v.map((x) => x / n);
    if (t >= rounds / 2) {
      logSum += Math.log(n);
      used++;
    }
  }
  return Math.exp(logSum / used);
}

/** Largest singular value, by power iteration on W^T W. */
export function largestSingular(W: number[][], rounds = 200): number {
  const r = makeRng(6);
  let v = W[0].map(() => r.normal());
  let s = 0;
  for (let t = 0; t < rounds; t++) {
    const u = matTVec(W, matVec(W, v));
    s = norm(u);
    v = u.map((x) => x / s);
  }
  return Math.sqrt(s);
}

export type RnnConfig = { n: number; inputs: number; burnIn: number };
export const RNN_DEFAULT: RnnConfig = { n: 24, inputs: 8, burnIn: 40 };

export type Curve = { norms: number[] };

/** A vanilla RNN whose recurrent matrix has been rescaled to spectral radius `rho`; the gradient norms k = 0..steps back. */
export function rnnGradient(rho: number, steps: number, linear: boolean, cfg: RnnConfig = RNN_DEFAULT, seed = 1): Curve & { sigma: number; rhoMeasured: number } {
  const r = makeRng(seed);
  const W = randMat(r, cfg.n, cfg.n, 1 / Math.sqrt(cfg.n));
  const measured = spectralRadius(W);
  for (const row of W) for (let j = 0; j < cfg.n; j++) row[j] *= rho / measured;
  const U = randMat(r, cfg.n, cfg.inputs, 1 / Math.sqrt(cfg.inputs));
  let h = new Array<number>(cfg.n).fill(0);
  const hs: number[][] = [];
  for (let t = 0; t < cfg.burnIn + steps; t++) {
    const x = Array.from({ length: cfg.inputs }, () => 0.3 * r.normal());
    const ux = matVec(U, x);
    const a = matVec(W, h).map((v, i) => v + ux[i]);
    h = linear ? a : a.map(Math.tanh);
    if (t >= cfg.burnIn) hs.push(h);
  }
  let g = Array.from({ length: cfg.n }, () => r.normal());
  const n0 = norm(g);
  g = g.map((x) => x / n0);
  const norms = [1];
  for (let k = 1; k <= steps; k++) {
    const h = hs[hs.length - k];
    g = matTVec(W, linear ? g : g.map((x, i) => x * (1 - h[i] * h[i])));
    norms.push(norm(g));
  }
  return { norms, sigma: largestSingular(W), rhoMeasured: spectralRadius(W) };
}

type LstmStep = { i: number[]; f: number[]; o: number[]; g: number[]; c: number[]; cPrev: number[]; h: number[] };

export function makeLstm(forgetBias: number, cfg: RnnConfig = RNN_DEFAULT, seed = 2) {
  const r = makeRng(seed);
  const { n, inputs } = cfg;
  const Wh = randMat(r, 4 * n, n, 1 / Math.sqrt(n));
  const Wx = randMat(r, 4 * n, inputs, 1 / Math.sqrt(inputs));
  const b = Array.from({ length: 4 * n }, (_, k) => (k >= n && k < 2 * n ? forgetBias : 0));
  return { Wh, Wx, b, n, inputs, r };
}
export type Lstm = ReturnType<typeof makeLstm>;

export function lstmForward(m: Lstm, xs: number[][], h0?: number[], c0?: number[]): LstmStep[] {
  const { n } = m;
  let h = h0 ?? new Array<number>(n).fill(0);
  let c = c0 ?? new Array<number>(n).fill(0);
  const out: LstmStep[] = [];
  for (const x of xs) {
    const wx = matVec(m.Wx, x);
    const z = matVec(m.Wh, h).map((v, k) => v + wx[k] + m.b[k]);
    const i = z.slice(0, n).map(sigmoid);
    const f = z.slice(n, 2 * n).map(sigmoid);
    const o = z.slice(2 * n, 3 * n).map(sigmoid);
    const g = z.slice(3 * n).map(Math.tanh);
    const cPrev = c;
    c = c.map((cv, k) => f[k] * cv + i[k] * g[k]);
    h = c.map((cv, k) => o[k] * Math.tanh(cv));
    out.push({ i, f, o, g, c, cPrev, h });
  }
  return out;
}

/** Back one step: gradients arriving at (h_t, c_t) become gradients at (h_{t-1}, c_{t-1}). */
export function lstmBackStep(m: Lstm, s: LstmStep, gh: number[], gc: number[]): { gh: number[]; gc: number[] } {
  const { n } = m;
  const tc = s.c.map(Math.tanh);
  const dc = gc.map((v, k) => v + gh[k] * s.o[k] * (1 - tc[k] * tc[k]));
  const dz = new Array<number>(4 * n);
  for (let k = 0; k < n; k++) {
    dz[k] = dc[k] * s.g[k] * s.i[k] * (1 - s.i[k]);
    dz[n + k] = dc[k] * s.cPrev[k] * s.f[k] * (1 - s.f[k]);
    dz[2 * n + k] = gh[k] * tc[k] * s.o[k] * (1 - s.o[k]);
    dz[3 * n + k] = dc[k] * s.i[k] * (1 - s.g[k] * s.g[k]);
  }
  return { gh: matTVec(m.Wh, dz), gc: dc.map((v, k) => v * s.f[k]) };
}

/** An LSTM of the same width; the gradient norms k = 0..steps back, and the mean forget gate it actually ran with. */
export function lstmGradient(forgetBias: number, steps: number, cfg: RnnConfig = RNN_DEFAULT, seed = 2): Curve & { meanForget: number } {
  const m = makeLstm(forgetBias, cfg, seed);
  const xs = Array.from({ length: cfg.burnIn + steps }, () => Array.from({ length: cfg.inputs }, () => 0.3 * m.r.normal()));
  const all = lstmForward(m, xs);
  const win = all.slice(cfg.burnIn);
  let gh = Array.from({ length: cfg.n }, () => m.r.normal());
  const n0 = norm(gh);
  gh = gh.map((x) => x / n0);
  let gc = new Array<number>(cfg.n).fill(0);
  const norms = [1];
  for (let k = 1; k <= steps; k++) {
    ({ gh, gc } = lstmBackStep(m, win[win.length - k], gh, gc));
    norms.push(norm(gh));
  }
  const meanForget = win.reduce((s, st) => s + st.f.reduce((a, b) => a + b, 0) / cfg.n, 0) / win.length;
  return { norms, meanForget };
}

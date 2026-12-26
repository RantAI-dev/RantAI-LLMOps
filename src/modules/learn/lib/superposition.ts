import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Elhage et al.'s toy model of superposition (lesson W2): x in R^n is sparse (each feature zero with probability S, otherwise uniform
 * on [0, 1]), h = W x in R^m with m < n, x' = ReLU(W^T W x + b), loss = sum_i I_i (x_i - x'_i)^2 with importances I_i = decay^i.
 * Trained with Adam, 600 steps of 200 samples; a snapshot of W is kept every 20 steps so a figure can scrub through training.
 */
export type ToySnapshot = { step: number; W: Float64Array; loss: number };
export type ToyRun = { n: number; m: number; imp: number[]; snaps: ToySnapshot[] };

export function trainToy(n: number, m: number, S: number, decay: number, seed: number, steps = 600, B = 200, lr = 0.08): ToyRun {
  const r = makeRng(seed);
  const W = Float64Array.from({ length: m * n }, () => r.normal() * 0.3);
  const b = new Float64Array(n);
  const imp = Array.from({ length: n }, (_, i) => Math.pow(decay, i));
  const mW = new Float64Array(m * n);
  const vW = new Float64Array(m * n);
  const mb = new Float64Array(n);
  const vb = new Float64Array(n);
  const x = new Float64Array(n);
  const h = new Float64Array(m);
  const gW = new Float64Array(m * n);
  const gb = new Float64Array(n);
  const dy = new Float64Array(n);
  const dh = new Float64Array(m);
  const snaps: ToySnapshot[] = [{ step: 0, W: Float64Array.from(W), loss: NaN }];
  for (let s = 1; s <= steps; s++) {
    gW.fill(0);
    gb.fill(0);
    let loss = 0;
    for (let k = 0; k < B; k++) {
      for (let i = 0; i < n; i++) x[i] = r.next() < S ? 0 : r.next();
      for (let a = 0; a < m; a++) {
        let t = 0;
        for (let i = 0; i < n; i++) t += W[a * n + i] * x[i];
        h[a] = t;
      }
      for (let i = 0; i < n; i++) {
        let t = b[i];
        for (let a = 0; a < m; a++) t += W[a * n + i] * h[a];
        const e = (t > 0 ? t : 0) - x[i];
        loss += imp[i] * e * e;
        dy[i] = t > 0 ? 2 * imp[i] * e : 0;
      }
      for (let a = 0; a < m; a++) {
        let t = 0;
        for (let i = 0; i < n; i++) t += W[a * n + i] * dy[i];
        dh[a] = t;
      }
      for (let i = 0; i < n; i++) {
        gb[i] += dy[i];
        for (let a = 0; a < m; a++) gW[a * n + i] += dy[i] * h[a] + dh[a] * x[i];
      }
    }
    const lrt = lr * Math.min(1, s / 20) * (0.5 + 0.5 * Math.cos((Math.PI * s) / steps));
    const adam = (p: Float64Array, g: Float64Array, mm: Float64Array, vv: Float64Array) => {
      for (let i = 0; i < p.length; i++) {
        const gi = g[i] / B;
        mm[i] = 0.9 * mm[i] + 0.1 * gi;
        vv[i] = 0.999 * vv[i] + 0.001 * gi * gi;
        p[i] -= (lrt * (mm[i] / (1 - 0.9 ** s))) / (Math.sqrt(vv[i] / (1 - 0.999 ** s)) + 1e-8);
      }
    };
    adam(W, gW, mW, vW);
    adam(b, gb, mb, vb);
    if (s % 20 === 0) snaps.push({ step: s, W: Float64Array.from(W), loss: loss / B });
  }
  return { n, m, imp, snaps };
}

/** Length of feature i's column of W (two hidden dimensions: W is 2 x n, row-major). */
export const featureNorm = (W: Float64Array, n: number, i: number): number => Math.hypot(W[i], W[n + i]);
/** Overlap W_i . W_j, an entry of W^T W (m = 2). */
export const overlap = (W: Float64Array, n: number, i: number, j: number): number => W[i] * W[j] + W[n + i] * W[n + j];

/** A feature counts as kept when its column is longer than 0.5. Also the largest overlap among kept pairs and the number of antipodal pairs. */
export function summarise(W: Float64Array, n: number): { kept: number; worst: number; worstPair: [number, number]; antipodal: number } {
  let kept = 0;
  for (let i = 0; i < n; i++) if (featureNorm(W, n, i) > 0.5) kept++;
  let worst = 0;
  let worstPair: [number, number] = [0, 1];
  let antipodal = 0;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (featureNorm(W, n, i) < 0.5 || featureNorm(W, n, j) < 0.5) continue;
      const g = overlap(W, n, i, j);
      if (g > worst) {
        worst = g;
        worstPair = [i, j];
      }
      if (g < -0.95 * Math.sqrt(overlap(W, n, i, i) * overlap(W, n, j, j))) antipodal++;
    }
  return { kept, worst, worstPair, antipodal };
}

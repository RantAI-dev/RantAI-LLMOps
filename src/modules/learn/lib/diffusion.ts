import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Diffusion on two interleaved half-moons (lesson M5). The data is a mixture of 48 narrow Gaussians, so the score of the noised
 * distribution is known in closed form and the "network" below is the ideal denoiser: every picture is exact, nothing is learned.
 */

export const T_TRAIN = 1000;
export type Schedule = "linear" | "cosine";
export type Sampler = "ddpm" | "ddim";

/** ᾱ_t for t = 1…1000 (`abar[t - 1]`). Linear: β from 1e-4 to 0.02 (Ho et al.). Cosine: Nichol and Dhariwal's offset 0.008, β capped at 0.999. */
export function alphaBar(kind: Schedule): Float64Array {
  const ab = new Float64Array(T_TRAIN);
  let p = 1;
  if (kind === "linear") {
    for (let i = 0; i < T_TRAIN; i++) {
      p *= 1 - (1e-4 + ((0.02 - 1e-4) * i) / (T_TRAIN - 1));
      ab[i] = p;
    }
  } else {
    const f = (x: number) => Math.cos(((x / T_TRAIN + 0.008) / 1.008) * (Math.PI / 2)) ** 2;
    for (let i = 0; i < T_TRAIN; i++) {
      const beta = Math.min(0.999, 1 - f(i + 1) / f(i));
      p *= 1 - beta;
      ab[i] = p;
    }
  }
  return ab;
}

export const SCHEDULES: Record<Schedule, Float64Array> = { linear: alphaBar("linear"), cosine: alphaBar("cosine") };

/** The forward jump from clean data to step t in one go: x_t = √ᾱ x₀ + √(1−ᾱ) ε. */
export function noise(x0: number, eps: number, abar: number): number {
  return Math.sqrt(abar) * x0 + Math.sqrt(1 - abar) * eps;
}

export const SIG0 = 0.12;
const KPER = 24;

/** Component means of the mixture, and which moon each belongs to (0 = upper, 1 = lower). */
export const MIX = (() => {
  const mu: [number, number][] = [];
  const cls: number[] = [];
  for (let m = 0; m < 2; m++)
    for (let k = 0; k < KPER; k++) {
      const th = (Math.PI * k) / (KPER - 1);
      const x = m === 0 ? Math.cos(th) : 1 - Math.cos(th);
      const y = m === 0 ? Math.sin(th) : 0.5 - Math.sin(th);
      mu.push([(x - 0.5) * 1.25, (y - 0.25) * 1.25]);
      cls.push(m);
    }
  return { mu, cls };
})();

/** The two moons as dense polylines (for drawing and for "is this sample on a moon"). */
export const ARC: [number, number, number][] = (() => {
  const pts: [number, number, number][] = [];
  for (let m = 0; m < 2; m++)
    for (let k = 0; k <= 200; k++) {
      const th = (Math.PI * k) / 200;
      const x = m === 0 ? Math.cos(th) : 1 - Math.cos(th);
      const y = m === 0 ? Math.sin(th) : 0.5 - Math.sin(th);
      pts.push([(x - 0.5) * 1.25, (y - 0.25) * 1.25, m]);
    }
  return pts;
})();

export function nearestArc(x: number, y: number): { d: number; cls: number } {
  let best = Infinity;
  let cls = 0;
  for (const p of ARC) {
    const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
    if (d < best) {
      best = d;
      cls = p[2];
    }
  }
  return { d: Math.sqrt(best), cls };
}

/**
 * The ideal noise prediction ε̂(x, t) for the mixture restricted to the moon `only` (−1: both moons). Under the forward noising
 * every component stays Gaussian with mean √ᾱ μ and variance ᾱσ₀² + (1−ᾱ); the score is the responsibility-weighted pull towards
 * the means, and ε̂ = −√(1−ᾱ) · score.
 */
export function epsHat(x: number, y: number, abar: number, only: number): [number, number] {
  const sa = Math.sqrt(abar);
  const v = abar * SIG0 * SIG0 + (1 - abar);
  const K = MIX.mu.length;
  const lw = new Float64Array(K);
  let best = -Infinity;
  for (let k = 0; k < K; k++) {
    if (only >= 0 && MIX.cls[k] !== only) {
      lw[k] = -Infinity;
      continue;
    }
    const dx = x - sa * MIX.mu[k][0];
    const dy = y - sa * MIX.mu[k][1];
    lw[k] = -(dx * dx + dy * dy) / (2 * v);
    if (lw[k] > best) best = lw[k];
  }
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let k = 0; k < K; k++) {
    if (lw[k] === -Infinity) continue;
    const w = Math.exp(lw[k] - best);
    sw += w;
    sx += w * (sa * MIX.mu[k][0] - x);
    sy += w * (sa * MIX.mu[k][1] - y);
  }
  const f = -Math.sqrt(1 - abar);
  return [(f * sx) / sw / v, (f * sy) / sw / v];
}

/** Classifier-free guidance: (1 + w) ε(x, c) − w ε(x). With no condition (`cond < 0`) it is the plain prediction. */
export function guidedEps(x: number, y: number, abar: number, cond: number, w: number): [number, number] {
  if (cond < 0) return epsHat(x, y, abar, -1);
  const u = epsHat(x, y, abar, -1);
  const c = epsHat(x, y, abar, cond);
  return [(1 + w) * c[0] - w * u[0], (1 + w) * c[1] - w * u[1]];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export type SampleRun = { traj: Float32Array; taus: number[]; M: number; S: number };

/** Sample `M` points with `S` steps of DDPM (η = 1) or DDIM (η = 0). `traj` holds every step: (S + 1) × M × 2 numbers. */
export function sampleDiffusion(o: { sched: Schedule; S: number; sampler: Sampler; cond: number; w: number; M: number; seed: number }): SampleRun {
  const ab = SCHEDULES[o.sched];
  const eta = o.sampler === "ddpm" ? 1 : 0;
  const rng = makeRng(o.seed);
  const { S, M } = o;
  const taus = Array.from({ length: S }, (_, i) => Math.round((T_TRAIN - 1) * (1 - i / Math.max(1, S - 1))));
  const traj = new Float32Array((S + 1) * M * 2);
  const x = new Float64Array(M * 2);
  for (let i = 0; i < M * 2; i++) x[i] = rng.normal();
  traj.set(x, 0);
  for (let i = 0; i < S; i++) {
    const a = ab[taus[i]];
    const ap = i + 1 < S ? ab[taus[i + 1]] : 1;
    const sig = eta * Math.sqrt(Math.max(0, ((1 - ap) / (1 - a)) * (1 - a / ap)));
    const dir = Math.sqrt(Math.max(0, 1 - ap - sig * sig));
    for (let m = 0; m < M; m++) {
      const px = x[2 * m];
      const py = x[2 * m + 1];
      const e = guidedEps(px, py, a, o.cond, o.w);
      const x0x = clamp((px - Math.sqrt(1 - a) * e[0]) / Math.sqrt(a), -3, 3);
      const x0y = clamp((py - Math.sqrt(1 - a) * e[1]) / Math.sqrt(a), -3, 3);
      x[2 * m] = Math.sqrt(ap) * x0x + dir * e[0] + sig * rng.normal();
      x[2 * m + 1] = Math.sqrt(ap) * x0y + dir * e[1] + sig * rng.normal();
    }
    traj.set(x, (i + 1) * M * 2);
  }
  return { traj, taus, M, S };
}

/** How many of the final samples sit within 0.3 of a moon, and what share of those are on the upper one. */
export function landing(run: SampleRun): { cls: Uint8Array; on: number; up: number } {
  const { traj, M, S } = run;
  const base = S * M * 2;
  const cls = new Uint8Array(M);
  let on = 0;
  let up = 0;
  for (let m = 0; m < M; m++) {
    const q = nearestArc(traj[base + 2 * m], traj[base + 2 * m + 1]);
    cls[m] = q.cls + (q.d < 0.3 ? 0 : 2);
    if (q.d < 0.3) {
      on++;
      if (q.cls === 0) up++;
    }
  }
  return { cls, on: on / M, up: on ? up / on : 0 };
}

/** 400 clean samples of the data, with the noise they will be mixed with in the forward half of the figure. */
export function dataset(M = 400, seed = 5): { x0: Float32Array; eps: Float32Array; cls: Uint8Array } {
  const rng = makeRng(seed);
  const x0 = new Float32Array(M * 2);
  const eps = new Float32Array(M * 2);
  const cls = new Uint8Array(M);
  for (let m = 0; m < M; m++) {
    const k = rng.int(MIX.mu.length);
    x0[2 * m] = MIX.mu[k][0] + SIG0 * rng.normal();
    x0[2 * m + 1] = MIX.mu[k][1] + SIG0 * rng.normal();
    cls[m] = MIX.cls[k];
    eps[2 * m] = rng.normal();
    eps[2 * m + 1] = rng.normal();
  }
  return { x0, eps, cls };
}

import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Full-batch gradient descent on a small regression, for the "read the loss curve" figure. The model is linear in 40 fixed
 * random cosine features of x, the target is sin(3x) + x/2 plus Gaussian noise, and the step size is given as a multiple
 * of the stability limit 2 / lambda_max (a step above 1.0 times the limit cannot converge).
 */
export type CurveConfig = {
  /** Number of training points. */
  n: number;
  /** Step size as a fraction of the stability limit. */
  frac: number;
  steps: number;
  /** Replace the training targets by a shuffled copy (a data bug); held-out targets stay correct. */
  shuffleLabels?: boolean;
  seed?: number;
};

export type CurveRun = { train: number[]; held: number[]; noiseFloor: number; guess: number };

export const NOISE_SD = 0.35;
const FEATURES = 40;
const target = (x: number) => Math.sin(3 * x) + x / 2;

export function runCurve(cfg: CurveConfig): CurveRun {
  const rng = makeRng(cfg.seed ?? 5);
  const omega = Array.from({ length: FEATURES }, () => 3 * rng.normal());
  const phase = Array.from({ length: FEATURES }, () => 2 * Math.PI * rng.next());
  const feat = (x: number) => Float64Array.from({ length: FEATURES }, (_, k) => Math.cos(omega[k] * x + phase[k]) / Math.sqrt(FEATURES / 2));
  const draw = (m: number) => {
    const xs = Array.from({ length: m }, () => -2 + 4 * rng.next());
    return { X: xs.map(feat), y: xs.map((x) => target(x) + NOISE_SD * rng.normal()) };
  };
  const tr = draw(cfg.n);
  const ho = draw(400);
  if (cfg.shuffleLabels) rng.shuffle(tr.y);

  // lambda_max of the Hessian (2/n) X^T X by power iteration.
  let v = Float64Array.from({ length: FEATURES }, () => 1);
  let lam = 1;
  for (let it = 0; it < 80; it++) {
    const u = new Float64Array(FEATURES);
    for (const row of tr.X) {
      let d = 0;
      for (let k = 0; k < FEATURES; k++) d += row[k] * v[k];
      for (let k = 0; k < FEATURES; k++) u[k] += (2 / cfg.n) * row[k] * d;
    }
    lam = Math.hypot(...u);
    v = u.map((q) => q / lam);
  }
  const lr = (cfg.frac * 2) / lam;

  const mse = (set: { X: Float64Array[]; y: number[] }, w: Float64Array) => {
    let s = 0;
    for (let i = 0; i < set.X.length; i++) {
      let p = 0;
      for (let k = 0; k < FEATURES; k++) p += set.X[i][k] * w[k];
      s += (p - set.y[i]) ** 2;
    }
    return s / set.X.length;
  };
  const w = new Float64Array(FEATURES);
  const train: number[] = [mse(tr, w)];
  const held: number[] = [mse(ho, w)];
  for (let s = 0; s < cfg.steps; s++) {
    const g = new Float64Array(FEATURES);
    for (let i = 0; i < cfg.n; i++) {
      let p = 0;
      for (let k = 0; k < FEATURES; k++) p += tr.X[i][k] * w[k];
      const e = (2 / cfg.n) * (p - tr.y[i]);
      for (let k = 0; k < FEATURES; k++) g[k] += e * tr.X[i][k];
    }
    for (let k = 0; k < FEATURES; k++) w[k] -= lr * g[k];
    train.push(mse(tr, w));
    held.push(mse(ho, w));
  }
  return { train, held, noiseFloor: NOISE_SD * NOISE_SD, guess: held[0] };
}

export type Diagnosis = "lr-high" | "lr-low" | "overfit" | "bug" | "done";
export const DIAGNOSES: { id: Diagnosis; label: string }[] = [
  { id: "lr-high", label: "The step is too large" },
  { id: "lr-low", label: "The step is too small, or the run too short" },
  { id: "overfit", label: "Over-fitting" },
  { id: "bug", label: "A bug in the data" },
  { id: "done", label: "Finished: nothing wrong" },
];

/** The five runs of the figure, each with the diagnosis a practitioner would give and the feature of the curve that gives it away. */
export const RUNS: { cfg: CurveConfig; right: Diagnosis; why: string }[] = [
  {
    cfg: { n: 400, frac: 0.9, steps: 800 },
    right: "done",
    why: "Both curves have flattened together, a little above the dashed line that marks the noise in the targets. There is nothing left to learn from this data, so more steps would not help.",
  },
  {
    cfg: { n: 60, frac: 1.15, steps: 120 },
    right: "lr-high",
    why: "The loss dips for a few steps and then climbs without stopping, on both curves. A step above the stability limit overshoots the valley by more each time.",
  },
  {
    cfg: { n: 25, frac: 0.9, steps: 1500 },
    right: "overfit",
    why: "Training loss falls far below the noise level, which no honest model of this data can reach, while the held-out curve stops improving and drifts up. The model is memorising the noise.",
  },
  {
    cfg: { n: 60, frac: 0.0008, steps: 400 },
    right: "lr-low",
    why: "Both curves are still sloping down at the right edge, steadily and together. Nothing is wrong except that the run was stopped, or the step chosen, too early.",
  },
  {
    cfg: { n: 52, frac: 0.9, steps: 1500, shuffleLabels: true, seed: 6 },
    right: "bug",
    why: "Training loss hardly moves, and held-out loss ends up worse than the starting guess. A model that learns nothing real while the held-out score gets worse points to targets that no longer match their inputs.",
  },
];

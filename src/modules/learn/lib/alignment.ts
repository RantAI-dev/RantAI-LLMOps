import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Lessons D5 and D6: one policy over three answers (A, B, C), a toy reward model that prefers A, and five rules for moving
 * the policy. Every rule returns the gradient of its own objective with respect to the policy's three logits and takes one
 * ascent step along it. For a softmax policy that gradient always has the same shape, a coordinate's own term minus the
 * mean of the terms under the policy:  d/dz_k sum_a p_a f_a = p_k (f_k - sum_a p_a f_a).  The unit tests check each rule
 * against a finite difference of its own objective.
 */

export type Probs = [number, number, number];

export function softmax3(z: ArrayLike<number>): Probs {
  const m = Math.max(z[0], z[1], z[2]);
  const e = [Math.exp(z[0] - m), Math.exp(z[1] - m), Math.exp(z[2] - m)];
  const s = e[0] + e[1] + e[2];
  return [e[0] / s, e[1] / s, e[2] / s];
}

/** The toy reward model: answer A is best, B a near miss, C wrong. `hack` inflates B, a reward model's mistake. */
export const reward = (hack = 0): [number, number, number] => [1, 0.45 + hack, -0.2];

export function kl(p: ArrayLike<number>, q: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += p[i] * Math.log((p[i] + 1e-12) / (q[i] + 1e-12));
  return s;
}

/** p_k (f_k - sum p f): the softmax gradient of sum_a p_a f_a with f held fixed. */
function softmaxGrad(p: ArrayLike<number>, f: ArrayLike<number>): number[] {
  let mean = 0;
  for (let i = 0; i < p.length; i++) mean += p[i] * f[i];
  return Array.from({ length: p.length }, (_, i) => p[i] * (f[i] - mean));
}

/** Gradient of -beta * KL(pi || ref) with respect to the logits: the leash. */
function klGrad(p: ArrayLike<number>, q: ArrayLike<number>, beta: number): number[] {
  if (!beta) return [0, 0, 0];
  const f = Array.from({ length: p.length }, (_, i) => Math.log((p[i] + 1e-12) / (q[i] + 1e-12)) + 1);
  return softmaxGrad(p, f).map((x) => -beta * x);
}

export type Step = {
  /** Logits after the step. */
  z: number[];
  before: Probs;
  after: Probs;
  /** KL of the new policy from the one before the step: how far this one step moved. */
  moved: number;
  /** PPO and GRPO: how many of the three action terms the clip switched off. */
  clipped?: number;
  /** TRPO: halvings needed to land inside the KL budget. */
  backtracks?: number;
  /** DPO: the margin beta * (log-ratio of the preferred minus log-ratio of the rejected). */
  margin?: number;
};

function apply(z: number[], g: number[], lr: number, extra: Partial<Step> = {}): Step {
  const before = softmax3(z);
  const nz = z.map((v, i) => v + lr * g[i]);
  const after = softmax3(nz);
  return { z: nz, before, after, moved: kl(after, before), ...extra };
}

export type RuleOptions = {
  lr?: number;
  beta?: number;
  clip?: number;
  hack?: number;
  group?: number;
  delta?: number;
  seed?: number;
  /** The logits of the policy that collected the data (PPO). */
  old?: number[];
};

/** Plain policy gradient with the mean reward as baseline: push up what scored above average. */
export function pgStep(z: number[], _ref: number[], o: RuleOptions = {}): Step {
  const p = softmax3(z);
  const R = reward(o.hack ?? 0);
  const b = p[0] * R[0] + p[1] * R[1] + p[2] * R[2];
  return apply(z, softmaxGrad(p, [R[0] - b, R[1] - b, R[2] - b]), o.lr ?? 0.5);
}

/**
 * PPO, J = sum_a min(p_a A_a, clip(p_a / p_old_a, 1 +- eps) p_old_a A_a). Where the clip binds the term no longer depends on
 * the policy, so it contributes nothing: the clip is a switch. `old` is the policy that collected the batch; the caller
 * refreshes it every few steps (passing the current policy makes every ratio 1 and PPO becomes policy gradient).
 */
export function ppoStep(z: number[], ref: number[], o: RuleOptions = {}): Step {
  const p = softmax3(z);
  const old = softmax3(o.old ?? z);
  const q = softmax3(ref);
  const R = reward(o.hack ?? 0);
  const eps = o.clip ?? 0.2;
  const b = p[0] * R[0] + p[1] * R[1] + p[2] * R[2];
  let clipped = 0;
  const m = p.map((pi, i) => {
    const A = R[i] - b;
    const r = pi / (old[i] + 1e-12);
    const binds = (A > 0 && r > 1 + eps) || (A < 0 && r < 1 - eps);
    if (binds) clipped++;
    return binds ? 0 : A;
  });
  const g = softmaxGrad(p, m);
  const k = klGrad(p, q, o.beta ?? 0.02);
  return apply(z, g.map((x, i) => x + k[i]), o.lr ?? 0.5, { clipped });
}

/**
 * TRPO: the natural gradient of a softmax policy is the advantage itself, and the KL of a step eta * A is about
 * (1/2) eta^2 sum p A^2, so the step that lands on the trust region is eta = sqrt(2 delta / sum p A^2). Near a
 * deterministic policy that approximation fails, so (as real TRPO does) the step is halved until the measured KL is inside delta.
 */
export function trpoStep(z: number[], _ref: number[], o: RuleOptions = {}): Step {
  const delta = o.delta ?? 0.01;
  const p = softmax3(z);
  const R = reward(o.hack ?? 0);
  const b = p[0] * R[0] + p[1] * R[1] + p[2] * R[2];
  const nat = R.map((r) => r - b);
  const quad = p[0] * nat[0] ** 2 + p[1] * nat[1] ** 2 + p[2] * nat[2] ** 2;
  let step = Math.sqrt((2 * delta) / (quad + 1e-12));
  let back = 0;
  for (; back <= 20; back++) {
    const after = softmax3(z.map((v, i) => v + step * nat[i]));
    if (kl(after, p) <= delta * 1.0001) break;
    step /= 2;
  }
  return apply(z, nat, step, { backtracks: back });
}

/** DPO on one pair (A preferred over C): L = -log sigma(beta [log pi_w/ref_w - log pi_l/ref_l]); no reward model, no sampling. */
export function dpoStep(z: number[], ref: number[], o: RuleOptions = {}): Step {
  const beta = o.beta ?? 0.5;
  const win = 0;
  const lose = 2;
  const p = softmax3(z);
  const q = softmax3(ref);
  const hw = beta * Math.log((p[win] + 1e-12) / (q[win] + 1e-12));
  const hl = beta * Math.log((p[lose] + 1e-12) / (q[lose] + 1e-12));
  const s = 1 / (1 + Math.exp(hw - hl)); // sigma(-margin): how wrong the pair still is
  const g = p.map((_, i) => beta * s * ((i === win ? 1 : 0) - (i === lose ? 1 : 0)));
  return apply(z, g, o.lr ?? 0.5, { margin: hw - hl });
}

/**
 * GRPO: draw a group of answers, standardise their rewards inside the group, use that as the advantage (no value head).
 * The estimator is a sum over the draws, d/dz_k sum_s A_s log pi(a_s) = (sum of A over draws that chose k) - p_k sum_s A_s.
 * Each group is used for one step, so the ratio is 1 and PPO's clip never binds here.
 */
export function grpoStep(z: number[], ref: number[], o: RuleOptions = {}): Step {
  const group = Math.max(2, Math.round(o.group ?? 8));
  const p = softmax3(z);
  const q = softmax3(ref);
  const R = reward(o.hack ?? 0);
  const rng = makeRng(o.seed ?? 3);
  const draws: number[] = [];
  for (let i = 0; i < group; i++) {
    let x = rng.next();
    let a = 0;
    while (a < 2 && (x -= p[a]) > 0) a++;
    draws.push(a);
  }
  const rs = draws.map((a) => R[a]);
  const mu = rs.reduce((s, x) => s + x, 0) / group;
  const sd = Math.sqrt(rs.reduce((s, x) => s + (x - mu) * (x - mu), 0) / group) + 1e-6;
  const sumA = [0, 0, 0];
  let totalA = 0;
  draws.forEach((a, i) => {
    const A = (rs[i] - mu) / sd;
    sumA[a] += A;
    totalA += A;
  });
  const g = p.map((pk, k) => (sumA[k] - pk * totalA) / group);
  const k = klGrad(p, q, o.beta ?? 0.02);
  return apply(z, g.map((x, i) => x + k[i]), o.lr ?? 0.5, { clipped: 0 });
}

export type RuleId = "pg" | "ppo" | "trpo" | "dpo" | "grpo";
export const RULES: Record<RuleId, (z: number[], ref: number[], o?: RuleOptions) => Step> = {
  pg: pgStep,
  ppo: ppoStep,
  trpo: trpoStep,
  dpo: dpoStep,
  grpo: grpoStep,
};

/** The objective a rule ascends, as a function of the logits: what the finite-difference tests differentiate. PPO's
 *  baseline and the sampled GRPO draws are held fixed, as the estimators hold them. */
export function objective(rule: "pg" | "ppo" | "dpo", z: number[], ref: number[], o: RuleOptions & { baseline?: number } = {}): number {
  const p = softmax3(z);
  const q = softmax3(ref);
  const R = reward(o.hack ?? 0);
  const bb = o.baseline ?? p[0] * R[0] + p[1] * R[1] + p[2] * R[2];
  if (rule === "pg") return p.reduce((s, pi, i) => s + pi * (R[i] - bb), 0);
  if (rule === "ppo") {
    const old = softmax3(o.old ?? ref);
    const eps = o.clip ?? 0.2;
    let J = 0;
    for (let i = 0; i < 3; i++) {
      const A = R[i] - bb;
      const r = p[i] / (old[i] + 1e-12);
      J += Math.min(r * A * old[i], Math.max(1 - eps, Math.min(1 + eps, r)) * A * old[i]);
    }
    return J - (o.beta ?? 0) * kl(p, q);
  }
  const beta = o.beta ?? 0.5;
  const hw = beta * Math.log((p[0] + 1e-12) / (q[0] + 1e-12));
  const hl = beta * Math.log((p[2] + 1e-12) / (q[2] + 1e-12));
  return -Math.log(1 + Math.exp(-(hw - hl))); // minus the loss, so it is ascended
}

/** Runs a rule for `steps` steps from a uniform policy, refreshing PPO's old policy every `refresh` steps. */
export function runRule(rule: RuleId, steps: number, o: RuleOptions = {}, refresh = 4): { path: Probs[]; steps: Step[]; z: number[]; clipped: number } {
  const ref = [0, 0, 0];
  let z = [0, 0, 0];
  let old = z;
  const path: Probs[] = [softmax3(z)];
  const out: Step[] = [];
  let clipped = 0;
  for (let i = 0; i < steps; i++) {
    if (i % refresh === 0) old = z;
    const st = RULES[rule](z, ref, { ...o, old, seed: (o.seed ?? 3) + i });
    z = st.z;
    clipped += st.clipped ?? 0;
    path.push(st.after);
    out.push(st);
  }
  return { path, steps: out, z, clipped };
}

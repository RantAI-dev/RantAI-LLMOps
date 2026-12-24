/**
 * Small reinforcement-learning toys for track R: a gridworld (value iteration, Q-learning, SARSA), a REINFORCE estimator with and
 * without a baseline, three bandit strategies, behaviour cloning against DAgger on a one-dimensional road, a Bradley-Terry fit, and
 * Monte Carlo tree search on a three-move game. Everything is seeded, so a setting always gives the same picture.
 *
 * Plain functions on typed arrays: no classes with parameter properties and no enums, so Node's strip-types can import this file
 * (the probe script does).
 */
import { makeRng, type Rng } from "@/modules/learn/lib/rng";

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

// ---------------------------------------------------------------------------------------------------------------------
// The gridworld: 5 columns, 4 rows, two walls, a goal (+1) and a pit (-1)
// ---------------------------------------------------------------------------------------------------------------------

export const GW = 5;
export const GH = 4;
export const WALLS: ReadonlySet<number> = new Set([1 * GW + 1, 2 * GW + 3]);
export const GOAL = 0 * GW + 4;
export const PIT = 1 * GW + 4;
export const START = 3 * GW + 0;
/** up, right, down, left */
export const ARROWS = ["↑", "→", "↓", "←"] as const;
export const ACTION_NAMES = ["↑ up", "→ right", "↓ down", "← left"] as const;
const DR = [-1, 0, 1, 0];
const DC = [0, 1, 0, -1];

export const isTerminal = (s: number) => s === GOAL || s === PIT;
export const gridStates = (): number[] => Array.from({ length: GW * GH }, (_, i) => i).filter((s) => !WALLS.has(s));

function move(s: number, a: number): number {
  const r = Math.floor(s / GW) + DR[a];
  const c = (s % GW) + DC[a];
  if (r < 0 || r >= GH || c < 0 || c >= GW) return s;
  const s2 = r * GW + c;
  return WALLS.has(s2) ? s : s2;
}
const rewardInto = (s2: number, step: number) => (s2 === GOAL ? 1 : s2 === PIT ? -1 : step);

/** P(s'|s,a) as [probability, next state, reward]: the intended move with 1 - slip, each sideways slide with slip / 2. */
export function transitions(s: number, a: number, slip: number, step: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const [p, b] of [[1 - slip, a], [slip / 2, (a + 1) % 4], [slip / 2, (a + 3) % 4]] as const) {
    if (p <= 0) continue;
    const s2 = move(s, b);
    out.push([p, s2, rewardInto(s2, step)]);
  }
  return out;
}

/** One Bellman backup for a single (state, action): sum over outcomes of p (r + gamma V(s')). */
export function qOf(V: ArrayLike<number>, s: number, a: number, g: number, slip: number, step: number): number {
  let q = 0;
  for (const [p, s2, r] of transitions(s, a, slip, step)) q += p * (r + g * (isTerminal(s2) ? 0 : V[s2]));
  return q;
}

/** Synchronous value iteration from V = 0. `Vs[k]` is V after k sweeps; `deltas[k]` the largest change made by sweep k (`deltas[0]` is NaN). */
export function valueIteration(g: number, slip: number, step: number, sweeps: number): { Vs: Float64Array[]; deltas: number[] } {
  const Vs = [new Float64Array(GW * GH)];
  const deltas = [Number.NaN];
  for (let k = 1; k <= sweeps; k++) {
    const V = Vs[k - 1];
    const next = new Float64Array(GW * GH);
    let d = 0;
    for (const s of gridStates()) {
      if (isTerminal(s)) continue;
      let best = -Infinity;
      for (let a = 0; a < 4; a++) best = Math.max(best, qOf(V, s, a, g, slip, step));
      next[s] = best;
      d = Math.max(d, Math.abs(best - V[s]));
    }
    Vs.push(next);
    deltas.push(d);
  }
  return { Vs, deltas };
}

/** The greedy action in each state, or -1 where every action ties (nothing to choose). */
export function greedyPolicy(V: ArrayLike<number>, g: number, slip: number, step: number): Int8Array {
  const pi = new Int8Array(GW * GH).fill(-1);
  for (const s of gridStates()) {
    if (isTerminal(s)) continue;
    const q = [0, 1, 2, 3].map((a) => qOf(V, s, a, g, slip, step));
    const hi = Math.max(...q);
    if (hi - Math.min(...q) > 1e-9) pi[s] = q.indexOf(hi);
  }
  return pi;
}

function sampleStep(s: number, a: number, slip: number, step: number, rng: Rng): [number, number] {
  const u = rng.next();
  const b = u < 1 - slip ? a : u < 1 - slip / 2 ? (a + 1) % 4 : (a + 3) % 4;
  const s2 = move(s, b);
  return [s2, rewardInto(s2, step)];
}

/** Index of the largest value; ties broken at random. */
function argmaxTies(q: readonly number[], rng: Rng): number {
  let hi = -Infinity;
  let ties: number[] = [];
  for (let i = 0; i < q.length; i++) {
    if (q[i] > hi + 1e-12) {
      hi = q[i];
      ties = [i];
    } else if (Math.abs(q[i] - hi) <= 1e-12) ties.push(i);
  }
  return ties.length === 1 ? ties[0] : ties[rng.int(ties.length)];
}

export type TdOptions = { algo?: "q" | "sarsa"; alpha?: number; eps?: number; g?: number; slip?: number; step?: number; episodes?: number; seed?: number; maxSteps?: number };

/** Q-learning or SARSA, epsilon-greedy, from the start cell. Returns the table, every episode's return and the last episode's path. */
export function tdControl(o: TdOptions): { Q: number[][]; returns: number[]; path: number[] } {
  const { algo = "q", alpha = 0.3, eps = 0.1, g = 0.9, slip = 0.2, step = -0.04, episodes = 50, seed = 7, maxSteps = 100 } = o;
  const rng = makeRng(seed);
  const Q = Array.from({ length: GW * GH }, () => [0, 0, 0, 0]);
  const act = (s: number) => (rng.next() < eps ? rng.int(4) : argmaxTies(Q[s], rng));
  const returns: number[] = [];
  let path: number[] = [];
  for (let ep = 0; ep < episodes; ep++) {
    let s = START;
    let a = act(s);
    let G = 0;
    path = [s];
    for (let t = 0; t < maxSteps; t++) {
      const [s2, rew] = sampleStep(s, a, slip, step, rng);
      G += rew;
      path.push(s2);
      if (isTerminal(s2)) {
        Q[s][a] += alpha * (rew - Q[s][a]);
        break;
      }
      const a2 = act(s2);
      const target = rew + g * (algo === "sarsa" ? Q[s2][a2] : Math.max(...Q[s2]));
      Q[s][a] += alpha * (target - Q[s][a]);
      s = s2;
      a = a2;
    }
    returns.push(G);
  }
  return { Q, returns, path };
}

/** Average undiscounted return of a fixed policy, by simulation. */
export function policyReturn(pi: ArrayLike<number>, slip: number, step: number, episodes: number, seed: number, maxSteps = 100): number {
  const rng = makeRng(seed);
  let total = 0;
  for (let e = 0; e < episodes; e++) {
    let s = START;
    let G = 0;
    for (let t = 0; t < maxSteps; t++) {
      const [s2, rew] = sampleStep(s, pi[s] < 0 ? 0 : pi[s], slip, step, rng);
      G += rew;
      s = s2;
      if (isTerminal(s)) break;
    }
    total += G;
  }
  return total / episodes;
}

// ---------------------------------------------------------------------------------------------------------------------
// REINFORCE on a softmax over four actions: the gradient estimate, with and without a baseline
// ---------------------------------------------------------------------------------------------------------------------

export const PG = { theta: [0.4, 0, 0.2, -0.2], mu: [0.2, 0.9, 0.5, 0.4] } as const;

export function softmax(z: readonly number[]): number[] {
  const m = Math.max(...z);
  const e = z.map((v) => Math.exp(v - m));
  const S = e.reduce((p, q) => p + q, 0);
  return e.map((v) => v / S);
}

/** The exact gradient of J(theta) = sum pi_a mu_a: dJ/dtheta_k = pi_k (mu_k - J). */
export function trueGrad(theta: readonly number[], mu: readonly number[]): { p: number[]; J: number; g: number[] } {
  const p = softmax(theta);
  const J = p.reduce((s, pk, k) => s + pk * mu[k], 0);
  return { p, J, g: p.map((pk, k) => pk * (mu[k] - J)) };
}

/**
 * `reps` REINFORCE estimates, each from a batch of N samples, without a baseline and with the leave-one-out batch mean as the
 * baseline (unbiased, because b_i never sees r_i). Rewards are mu[a] + offset + sigma * noise.
 */
export function pgEstimates(o: { theta: readonly number[]; mu: readonly number[]; sigma: number; offset: number; N: number; reps: number; seed: number }): { none: number[][]; base: number[][] } {
  const { theta, mu, sigma, offset, N, reps, seed } = o;
  const rng = makeRng(seed);
  const p = softmax(theta);
  const K = theta.length;
  const none: number[][] = [];
  const base: number[][] = [];
  for (let k = 0; k < reps; k++) {
    const acts: number[] = [];
    const rews: number[] = [];
    for (let i = 0; i < N; i++) {
      let u = rng.next();
      let a = 0;
      while (a < K - 1 && u >= p[a]) {
        u -= p[a];
        a++;
      }
      acts.push(a);
      rews.push(mu[a] + offset + sigma * rng.normal());
    }
    const sum = rews.reduce((s, v) => s + v, 0);
    const g0 = new Array<number>(K).fill(0);
    const g1 = new Array<number>(K).fill(0);
    for (let i = 0; i < N; i++) {
      const b = N > 1 ? (sum - rews[i]) / (N - 1) : 0;
      for (let j = 0; j < K; j++) {
        const score = (acts[i] === j ? 1 : 0) - p[j];
        g0[j] += (rews[i] * score) / N;
        g1[j] += ((rews[i] - b) * score) / N;
      }
    }
    none.push(g0);
    base.push(g1);
  }
  return { none, base };
}

/** Mean per component, variance per component (n - 1) and the variance summed over components. */
export function moments(list: readonly number[][]): { mean: number[]; vr: number[]; total: number } {
  const K = list[0].length;
  const n = list.length;
  const mean = new Array<number>(K).fill(0);
  const vr = new Array<number>(K).fill(0);
  for (const g of list) for (let j = 0; j < K; j++) mean[j] += g[j] / n;
  for (const g of list) for (let j = 0; j < K; j++) vr[j] += (g[j] - mean[j]) ** 2 / (n - 1);
  return { mean, vr, total: vr.reduce((s, v) => s + v, 0) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Bandits: epsilon-greedy, UCB1, Thompson sampling on win/lose arms
// ---------------------------------------------------------------------------------------------------------------------

/** Gamma(k, 1) for k >= 1 (Marsaglia and Tsang), all a Beta(1 + wins, 1 + losses) posterior needs. */
function gammaSample(k: number, rng: Rng): number {
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = rng.normal();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng.next();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
const betaSample = (a: number, b: number, rng: Rng) => {
  const x = gammaSample(a, rng);
  return x / (x + gammaSample(b, rng));
};

export type BanditAlg = "eps" | "ucb" | "ts";

/**
 * One run of one strategy. Regret is the pseudo-regret sum_t (mu* - mu_{a_t}), recorded at `marks` evenly spaced rounds so every
 * curve has the same number of points. `n[i]` counts pulls of arm i (arm 0 is the best).
 */
export function banditRun(alg: BanditAlg, means: readonly number[], T: number, seed: number, eps: number, marks = 120): { curve: [number, number][]; n: number[]; reg: number } {
  const rng = makeRng(seed);
  const K = means.length;
  const best = Math.max(...means);
  const n = new Array<number>(K).fill(0);
  const wins = new Array<number>(K).fill(0);
  const curve: [number, number][] = [[0, 0]];
  let reg = 0;
  const every = Math.max(1, Math.floor(T / marks));
  for (let t = 1; t <= T; t++) {
    let a = 0;
    if (alg === "ts") {
      let hi = -1;
      for (let i = 0; i < K; i++) {
        const v = betaSample(1 + wins[i], 1 + n[i] - wins[i], rng);
        if (v > hi) {
          hi = v;
          a = i;
        }
      }
    } else if (t <= K) a = t - 1; // epsilon-greedy and UCB1 try each arm once
    else if (alg === "ucb") {
      let hi = -Infinity;
      for (let i = 0; i < K; i++) {
        const v = wins[i] / n[i] + Math.sqrt((2 * Math.log(t)) / n[i]);
        if (v > hi) {
          hi = v;
          a = i;
        }
      }
    } else if (rng.next() < eps) a = rng.int(K);
    else {
      let hi = -Infinity;
      for (let i = 0; i < K; i++) {
        const v = wins[i] / n[i];
        if (v > hi) {
          hi = v;
          a = i;
        }
      }
    }
    const win = rng.next() < means[a] ? 1 : 0;
    n[a]++;
    wins[a] += win;
    reg += best - means[a];
    if (t % every === 0 || t === T) curve.push([t, reg]);
  }
  return { curve, n, reg };
}

/** Arm means for the race: the best pays 0.6, the others fall away from it by the gap. */
export const raceMeans = (gap: number): number[] => [0.6, 0.6 - gap, 0.55 - gap, 0.5 - gap, 0.45 - gap].map((v) => Math.max(0.02, v));

export type RaceCurve = { mean: [number, number][]; lo: [number, number][]; hi: [number, number][]; final: number; best: number };

/** Mean, 10th and 90th percentile of cumulative regret over `runs` seeds, and the share of pulls that went to the best arm. */
export function race(alg: BanditAlg, means: readonly number[], T: number, runs: number, seed: number, eps: number): RaceCurve {
  const rs = [];
  for (let k = 0; k < runs; k++) rs.push(banditRun(alg, means, T, seed + k, eps));
  const m = rs[0].curve.length;
  const mean: [number, number][] = [];
  const lo: [number, number][] = [];
  const hi: [number, number][] = [];
  for (let i = 0; i < m; i++) {
    const vs = rs.map((x) => x.curve[i][1]).sort((p, q) => p - q);
    const t = rs[0].curve[i][0];
    mean.push([t, vs.reduce((p, q) => p + q, 0) / vs.length]);
    lo.push([t, vs[Math.floor(0.1 * (vs.length - 1))]]);
    hi.push([t, vs[Math.ceil(0.9 * (vs.length - 1))]]);
  }
  const best = rs.reduce((p, x) => p + x.n[0], 0) / rs.length / T;
  return { mean, lo, hi, final: mean[mean.length - 1][1], best };
}

// ---------------------------------------------------------------------------------------------------------------------
// Imitation: a car in a crosswind. Behaviour cloning against DAgger.
// ---------------------------------------------------------------------------------------------------------------------

/** Lateral position y moves by y' = y + a + d + w. The expert steers a* = -d - y/2. The learner is a table over 40 bands of y in [-2, 2]. */
export const IM = { T: 80, d: 0.25, w: 0.15, half: 2, bins: 40 } as const;
export const bandOf = (y: number) => Math.max(0, Math.min(IM.bins - 1, Math.floor(((y + IM.half) / (2 * IM.half)) * IM.bins)));
export const expertAction = (y: number) => -IM.d - 0.5 * y;

export type Table = { a: number[]; seen: boolean[] };

/** The mean expert label in each band that has data; zero steering in any band that has none. */
function fitTable(data: readonly [number, number][]): Table {
  const sum = new Array<number>(IM.bins).fill(0);
  const cnt = new Array<number>(IM.bins).fill(0);
  for (const [y, a] of data) {
    const b = bandOf(y);
    sum[b] += a;
    cnt[b]++;
  }
  return { a: sum.map((v, i) => (cnt[i] ? v / cnt[i] : 0)), seen: cnt.map((c) => c > 0) };
}

export type Drive = { ys: number[]; crashed: number };

/** One drive; it stops at the edge of the road. `execNoise` is extra noise on the executed action (the expert's drives are noisy, its labels are not). */
function rollout(policy: (y: number) => number, rng: Rng, execNoise = 0): Drive {
  let y = 0;
  const ys = [0];
  let crashed = -1;
  for (let t = 0; t < IM.T; t++) {
    const a = policy(y) + execNoise * rng.normal();
    y = y + a + IM.d + IM.w * rng.normal();
    ys.push(y);
    if (Math.abs(y) > IM.half) {
      crashed = t + 1;
      break;
    }
  }
  return { ys, crashed };
}

export type Eval = { runs: Drive[]; alive: number[]; crash: number };
const summarise = (runs: Drive[]): Eval => ({
  runs,
  alive: Array.from({ length: IM.T + 1 }, (_, t) => runs.filter((x) => x.crashed < 0 || x.crashed > t).length / runs.length),
  crash: runs.filter((x) => x.crashed >= 0).length / runs.length,
});

export type Imitation = { bc: Table; dag: Table; BC: Eval; DAG: Eval; EX: Eval; nData: number; nAgg: number };

export function imitation(o: { sigmaE: number; rounds: number; seed: number; demos?: number; perRound?: number; evalN?: number }): Imitation {
  const { sigmaE, rounds, seed, demos = 5, perRound = 5, evalN = 40 } = o;
  const rng = makeRng(seed);
  const data: [number, number][] = [];
  for (let k = 0; k < demos; k++) {
    const ro = rollout(expertAction, rng, sigmaE);
    for (let i = 0; i < ro.ys.length - 1; i++) data.push([ro.ys[i], expertAction(ro.ys[i])]);
  }
  const bc = fitTable(data);
  let dag = bc;
  const agg = data.slice();
  for (let k = 0; k < rounds; k++) {
    const table = dag;
    for (let j = 0; j < perRound; j++) {
      const ro = rollout((y) => table.a[bandOf(y)], rng);
      // the expert labels every state the learner visited
      for (const y of ro.ys) if (Math.abs(y) <= IM.half) agg.push([y, expertAction(y)]);
    }
    dag = fitTable(agg);
  }
  const test = (policy: (y: number) => number) => {
    const re = makeRng(seed * 7919 + 1);
    const runs: Drive[] = [];
    for (let k = 0; k < evalN; k++) runs.push(rollout(policy, re));
    return summarise(runs);
  };
  return { bc, dag, BC: test((y) => bc.a[bandOf(y)]), DAG: test((y) => dag.a[bandOf(y)]), EX: test(expertAction), nData: data.length, nAgg: agg.length };
}

// ---------------------------------------------------------------------------------------------------------------------
// Bradley-Terry: a reward from "this one is better"
// ---------------------------------------------------------------------------------------------------------------------

export const BT_TRUE = [-1.2, -0.4, 0, 0.3, 0.9, 1.5] as const;
export const BT_NAMES = ["A", "B", "C", "D", "E", "F"] as const;

/** `M` comparisons of random pairs; the recorded winner is flipped with probability `flip`. Each pair is [winner, loser]. */
export function btData(rTrue: readonly number[], M: number, flip: number, seed: number): [number, number][] {
  const rng = makeRng(seed);
  const K = rTrue.length;
  const out: [number, number][] = [];
  for (let m = 0; m < M; m++) {
    const i = rng.int(K);
    let j = rng.int(K - 1);
    if (j >= i) j++;
    let iWins = rng.next() < sigmoid(rTrue[i] - rTrue[j]);
    if (rng.next() < flip) iWins = !iWins;
    out.push(iWins ? [i, j] : [j, i]);
  }
  return out;
}

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => row.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const f = M[i][c] / M[c][c];
      for (let j = c; j <= n; j++) M[i][j] -= f * M[c][j];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Maximum likelihood by Newton's method, with a small ridge (lambda) so a perfectly separated item stays finite, and the rewards
 * centred on zero (only differences count). `ll` is the log-likelihood of the pairs at the fitted rewards.
 */
export function btFit(K: number, pairs: readonly (readonly [number, number])[], lambda = 0.05, iters = 40): { r: number[]; ll: number } {
  const rr = new Array<number>(K).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = rr.map((v) => -lambda * v);
    const H = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => (i === j ? lambda : 0)));
    for (const [w, l] of pairs) {
      const p = sigmoid(rr[w] - rr[l]);
      g[w] += 1 - p;
      g[l] -= 1 - p;
      const h = p * (1 - p);
      H[w][w] += h;
      H[l][l] += h;
      H[w][l] -= h;
      H[l][w] -= h;
    }
    const stepv = solveLinear(H, g);
    for (let i = 0; i < K; i++) rr[i] += stepv[i];
  }
  const mean = rr.reduce((s, v) => s + v, 0) / K;
  const fitted = rr.map((v) => v - mean);
  let ll = 0;
  for (const [w, l] of pairs) ll += Math.log(sigmoid(fitted[w] - fitted[l]));
  return { r: fitted, ll };
}

// ---------------------------------------------------------------------------------------------------------------------
// Monte Carlo tree search on a three-move game
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A picks a move, B replies, A moves again, and the leaf says who won (1 = A). Move c is the trap: two of B's three replies lose
 * for B, so random play rates it best, and the third reply refutes it. Move b is the only one A can force a win from.
 */
const GAME: { m: string; kids: number[][] }[] = [
  { m: "a", kids: [[0, 0], [1, 0]] },
  { m: "b", kids: [[1, 0], [0, 1]] },
  { m: "c", kids: [[1, 1], [1, 1], [0, 0]] },
];

export type GameNode = { id: number; parent: number; depth: number; kids: number[]; toMove: "A" | "B" | null; name: string; value?: number };

export function gameTree(): GameNode[] {
  const nodes: GameNode[] = [{ id: 0, parent: -1, depth: 0, kids: [], toMove: "A", name: "root" }];
  const add = (parent: number, name: string, toMove: "A" | "B" | null, value?: number) => {
    const id = nodes.length;
    nodes.push({ id, parent, depth: nodes[parent].depth + 1, kids: [], toMove, name, value });
    nodes[parent].kids.push(id);
    return id;
  };
  for (const g of GAME) {
    const a = add(0, g.m, "B");
    g.kids.forEach((leaves, j) => {
      const b = add(a, g.m + (j + 1), "A");
      leaves.forEach((v, k) => add(b, g.m + (j + 1) + "abc"[k], null, v));
    });
  }
  return nodes;
}

export function minimax(nodes: readonly GameNode[], id: number): number {
  const n = nodes[id];
  if (!n.kids.length) return n.value ?? 0;
  const v = n.kids.map((k) => minimax(nodes, k));
  return n.toMove === "A" ? Math.max(...v) : Math.min(...v);
}

/** A's win rate under uniformly random play from this node. */
export function randomValue(nodes: readonly GameNode[], id: number): number {
  const n = nodes[id];
  if (!n.kids.length) return n.value ?? 0;
  return n.kids.reduce((s, k) => s + randomValue(nodes, k), 0) / n.kids.length;
}

export type McStats = { N: number[]; W: number[]; inTree: boolean[] };

/** UCT score of child `k` for the player to move at its parent: Q is A's win rate, so B scores a child by 1 - Q. Unvisited children score infinity. */
export function uct(nodes: readonly GameNode[], st: McStats, parent: number, k: number, c: number): number {
  if (!st.N[k]) return Infinity;
  const q = st.W[k] / st.N[k];
  const own = nodes[parent].toMove === "A" ? q : 1 - q;
  return own + c * Math.sqrt(Math.log(st.N[parent]) / st.N[k]);
}

export type McLast = { path: number[]; added: number; roll: number[]; result: number };

/** Run `iters` iterations. Returns the statistics before and after the last one, and that iteration's path, new node, rollout and result. */
export function mcts(nodes: readonly GameNode[], iters: number, c: number, seed: number): { before: McStats; after: McStats; last: McLast } {
  const rng = makeRng(seed);
  const st: McStats = { N: new Array<number>(nodes.length).fill(0), W: new Array<number>(nodes.length).fill(0), inTree: new Array<boolean>(nodes.length).fill(false) };
  st.inTree[0] = true;
  let before: McStats = { N: st.N.slice(), W: st.W.slice(), inTree: st.inTree.slice() };
  let last: McLast = { path: [0], added: -1, roll: [0], result: 0 };
  for (let it = 0; it < iters; it++) {
    if (it === iters - 1) before = { N: st.N.slice(), W: st.W.slice(), inTree: st.inTree.slice() };
    const path = [0];
    let id = 0;
    // selection: descend while every child is already in the tree
    while (nodes[id].kids.length && nodes[id].kids.every((k) => st.inTree[k])) {
      const ks = nodes[id].kids;
      let hi = -Infinity;
      let pick = ks[0];
      for (const k of ks) {
        const v = uct(nodes, st, id, k, c);
        if (v > hi + 1e-12) {
          hi = v;
          pick = k;
        }
      }
      id = pick;
      path.push(id);
    }
    // expansion: add one child that is not in the tree yet
    let added = -1;
    if (nodes[id].kids.length) {
      const fresh = nodes[id].kids.filter((k) => !st.inTree[k]);
      added = fresh[rng.int(fresh.length)];
      st.inTree[added] = true;
      id = added;
      path.push(id);
    }
    // rollout: random moves to the end of the game
    const roll = [id];
    let x = id;
    while (nodes[x].kids.length) {
      x = nodes[x].kids[rng.int(nodes[x].kids.length)];
      roll.push(x);
    }
    const result = nodes[x].value ?? 0;
    // backup
    for (const p of path) {
      st.N[p]++;
      st.W[p] += result;
    }
    last = { path, added, roll, result };
  }
  return { before, after: st, last };
}

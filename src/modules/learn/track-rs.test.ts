import { describe, expect, it } from "vitest";

import { FORMATS, encode, gradientShares, limits, maxFinite } from "@/modules/learn/lib/floatfmt";
import {
  DEFAULT_SETTINGS,
  bandsFor,
  candidateProbability,
  estimate,
  jaccard,
  makeCrawl,
  nearPairsWithAndWithoutExtraction,
  runPipeline,
  shingles,
  signature,
} from "@/modules/learn/lib/minhash";
import {
  BT_TRUE,
  GOAL,
  IM,
  START,
  banditRun,
  btData,
  btFit,
  gameTree,
  imitation,
  mcts,
  minimax,
  pgEstimates,
  race,
  raceMeans,
  randomValue,
  tdControl,
  trueGrad,
  valueIteration,
  moments,
  PG,
} from "@/modules/learn/lib/rl";
import {
  TRUE_LAW,
  bubbleFormula,
  fitLaw,
  fusion,
  GPUS,
  makeRuns,
  optimum,
  parallelPlan,
  pipeline,
  trainingCost,
} from "@/modules/learn/lib/systems";

const G = 0.9;
const SLIP = 0.2;
const STEP = -0.04;

describe("R1: value iteration on the gridworld", () => {
  const { Vs, deltas } = valueIteration(G, SLIP, STEP, 60);
  it("starts at zero, and the goal's neighbour reaches 0.792 after one sweep", () => {
    expect(Vs[0].every((v) => v === 0)).toBe(true);
    expect(deltas[1]).toBeCloseTo(0.792, 3);
  });
  it("matches the numbers quoted in the lesson after five sweeps", () => {
    expect(Vs[5][START]).toBeCloseTo(-0.164, 3);
    expect(Vs[5][3]).toBeCloseTo(0.924, 3);
  });
  it("shrinks the largest change at least by gamma every sweep after the first few", () => {
    for (let k = 10; k < 60; k++) expect(deltas[k + 1]).toBeLessThanOrEqual(deltas[k] * G + 1e-12);
  });
  it("never leaves the goal cell with value", () => {
    expect(Vs[60][GOAL]).toBe(0);
  });
});

describe("R2: temporal-difference control", () => {
  const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
  it("is reproducible and has learned little after 50 episodes, much more after 500", () => {
    const o = { g: G, slip: SLIP, step: STEP, alpha: 0.5, eps: 0.1, seed: 7 };
    const a = tdControl({ ...o, episodes: 50 });
    const b = tdControl({ ...o, episodes: 50 });
    expect(a.returns).toEqual(b.returns);
    const long = tdControl({ ...o, episodes: 500 });
    expect(mean(long.returns.slice(-50))).toBeGreaterThan(mean(a.returns.slice(-50)) + 0.3);
  });
});

describe("R3: policy-gradient variance", () => {
  const o = { theta: PG.theta, mu: PG.mu, sigma: 0.3, N: 8, reps: 400, seed: 3 };
  it("the exact gradient sums to zero (softmax logits are shift-invariant)", () => {
    const { g } = trueGrad(PG.theta, PG.mu);
    expect(g.reduce((p, q) => p + q, 0)).toBeCloseTo(0, 12);
  });
  it("a reward offset inflates the variance without a baseline, and a baseline removes it", () => {
    const e = pgEstimates({ ...o, offset: 5 });
    const mn = moments(e.none);
    const mb = moments(e.base);
    expect(mn.total / mb.total).toBeGreaterThan(100);
  });
});

describe("R4: the bandit race", () => {
  it("UCB1 beats epsilon-greedy at the default setting and Thompson sampling beats both", () => {
    const means = raceMeans(0.2);
    const r = (a: "eps" | "ucb" | "ts") => race(a, means, 10000, 12, 1, 0.1).final;
    const e = r("eps");
    const u = r("ucb");
    const t = r("ts");
    expect(u).toBeLessThan(e);
    expect(t).toBeLessThan(u);
  });
  it("is reproducible from its seed", () => {
    const a = banditRun("ucb", raceMeans(0.2), 500, 9, 0.1);
    const b = banditRun("ucb", raceMeans(0.2), 500, 9, 0.1);
    expect(a.curve).toEqual(b.curve);
  });
});

describe("R5: imitation and Bradley-Terry", () => {
  it("behaviour cloning crashes at the default seed and DAgger does not", () => {
    const r = imitation({ sigmaE: 0, rounds: 2, seed: 7, demos: 1 });
    expect(r.BC.crash).toBeGreaterThan(0.3);
    expect(r.DAG.crash).toBeLessThan(0.05);
    expect(r.EX.crash).toBe(0);
    expect(IM.T).toBe(80);
  });
  it("the Bradley-Terry fit orders the six models like the truth when data are plentiful", () => {
    const fit = btFit(6, btData(BT_TRUE, 400, 0.1, 4));
    for (let i = 1; i < 6; i++) expect(fit.r[i]).toBeGreaterThan(fit.r[i - 1]);
  });
});

describe("R6: Monte Carlo tree search", () => {
  const nodes = gameTree();
  it("minimax picks b at the root and random play prefers c", () => {
    const kids = nodes[0].kids;
    const m = kids.map((k) => minimax(nodes, k));
    const rv = kids.map((k) => randomValue(nodes, k));
    expect(kids).toHaveLength(3);
    expect(m.indexOf(Math.max(...m))).toBe(1);
    expect(rv[2]).toBeCloseTo(2 / 3, 6);
  });
  it("with many iterations the search visits b most and rates it near 0.95", () => {
    const { after } = mcts(nodes, 300, 1.4, 1);
    const kids = nodes[0].kids;
    const n = kids.map((k) => after.N[k]);
    expect(n.indexOf(Math.max(...n))).toBe(1);
    expect(after.W[kids[1]] / after.N[kids[1]]).toBeGreaterThan(0.9);
  });
});

describe("S1: the cost of a training run", () => {
  it("6ND for 7B on 2T tokens on 1,000 H100s at 40 % MFU is 2.46 days", () => {
    const c = trainingCost({ N: 7e9, D: 2e12, prec: "mixed", opt: "adamw", gpu: "H100", mfu: 0.4, gpus: 1000, ckpt: false });
    expect(c.flops).toBeCloseTo(8.4e22, -20);
    expect(c.wallSeconds / 86400).toBeCloseTo(2.458, 2);
    expect(c.bytesPerParam).toBe(16);
  });
});

describe("S2: fusion", () => {
  it("fusing four elementwise ops cuts the traffic four times and is 3.4 times faster on an H100", () => {
    const f = fusion(4, 2 ** 27, GPUS.H100);
    expect(f.unfusedBytes / 1e9).toBeCloseTo(2.28, 2);
    expect(f.fusedBytes / 1e6).toBeCloseTo(671, 0);
    expect(f.unfusedTime / f.fusedTime).toBeCloseTo(3.41, 1);
    expect(f.fusedIntensity).toBeCloseTo(2.2, 1);
  });
});

describe("S3: number formats", () => {
  it("encodes bf16 0.1 as 0 01111011 1001101", () => {
    const e = encode(0.1, FORMATS.bf16);
    expect(e.field).toBe(0b01111011);
    expect(e.mant).toBe(0b1001101);
    expect(e.value).toBeCloseTo(0.10009765625, 14);
  });
  it("has the textbook limits", () => {
    expect(maxFinite(FORMATS.fp16)).toBe(65504);
    expect(maxFinite(FORMATS.e4m3)).toBe(448);
    expect(maxFinite(FORMATS.e5m2)).toBe(57344);
    expect(limits(FORMATS.bf16).eps).toBe(2 ** -7);
    expect(limits(FORMATS.fp16).minNormal).toBe(2 ** -14);
  });
  it("overflows fp16 at 70000 and rounds ties to even", () => {
    expect(encode(70000, FORMATS.fp16).kind).toBe("overflow");
    expect(encode(1 + 2 ** -11, FORMATS.fp16).value).toBe(1);
  });
  it("fp16 gradients: about one in six vanish without loss scaling, almost none with 2^12, none in bf16", () => {
    const a = gradientShares(FORMATS.fp16, 0);
    const b = gradientShares(FORMATS.fp16, 12);
    const c = gradientShares(FORMATS.bf16, 0);
    expect(a.zeroOrOverflow).toBeGreaterThan(0.15);
    expect(a.zeroOrOverflow).toBeLessThan(0.2);
    expect(b.zeroOrOverflow).toBeLessThan(0.01);
    expect(c.normal).toBe(1);
  });
});

describe("S4: parallelism", () => {
  it("the simulated pipeline bubble equals (p-1)/(m+p-1) for both schedules", () => {
    for (const [p, m] of [
      [4, 8],
      [4, 4],
      [8, 8],
      [2, 16],
    ] as const) {
      for (const k of ["gpipe", "1f1b"] as const) expect(pipeline(p, m, k).bubble).toBeCloseTo(bubbleFormula(p, m), 9);
    }
  });
  it("the default 70B plan uses 128 GPUs and about 67 GB per GPU", () => {
    const r = parallelPlan({ N: 70e9, dp: 8, tp: 4, pp: 4, m: 8, zero: 1, sched: "1f1b" });
    expect(r.gpus).toBe(128);
    expect(r.total / 1e9).toBeCloseTo(67.0, 0);
  });
});

describe("S5: near-duplicate detection", () => {
  const crawl = makeCrawl();
  it("makes 360 pages deterministically", () => {
    expect(crawl.docs).toHaveLength(360);
    expect(makeCrawl().docs[5].raw).toEqual(crawl.docs[5].raw);
  });
  it("the MinHash estimate tracks the true Jaccard", () => {
    const a = shingles(crawl.docs[0].raw);
    const b = shingles(crawl.docs[1].raw);
    const j = jaccard(a, b);
    expect(Math.abs(estimate(signature(a, 256), signature(b, 256)) - j)).toBeLessThan(0.15);
    expect(estimate(signature(a, 64), signature(a, 64))).toBe(1);
  });
  it("16 bands of 8 rows put the midpoint near 0.71, and the S-curve gives 61 % at J = 0.7", () => {
    const { b, r, at } = bandsFor(128, 0.7);
    expect([b, r]).toEqual([16, 8]);
    expect(at).toBeCloseTo(0.71, 2);
    expect(candidateProbability(0.7, 16, 8)).toBeCloseTo(0.6133, 3);
  });
  it("the funnel only shrinks, and extraction matters for finding near-duplicates", () => {
    const r = runPipeline(crawl, DEFAULT_SETTINGS);
    for (let i = 1; i < r.counts.length; i++) expect(r.counts[i].docs).toBeLessThanOrEqual(r.counts[i - 1].docs);
    expect(r.counts[0].docs).toBe(360);
    const n = nearPairsWithAndWithoutExtraction(crawl);
    expect(n.withExtraction.truePairs).toBeGreaterThan(n.withoutExtraction.truePairs * 3);
  });
});

describe("S6: fitting a scaling law", () => {
  it("the closed-form optimum at 1e23 FLOPs is 14.6B parameters and 78 tokens per parameter", () => {
    const o = optimum(TRUE_LAW, 1e23);
    expect(o.N).toBeCloseTo(1.4598e10, -7);
    expect(o.D / o.N).toBeCloseTo(78.2, 1);
    expect(6 * o.N * o.D).toBeCloseTo(1e23, -17);
  });
  it("fitting noise-free runs recovers the law", () => {
    const f = fitLaw(makeRuns(1, 0));
    expect(f).not.toBeNull();
    expect(f!.a).toBeCloseTo(0.34, 2);
    expect(f!.b).toBeCloseTo(0.28, 2);
  });
});

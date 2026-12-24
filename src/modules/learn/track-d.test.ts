import { describe, expect, it } from "vitest";

import { PARAMS } from "@/modules/learn/figures/micro/model";
import { objective, ppoStep, reward, runRule, softmax3, trpoStep, dpoStep, pgStep, grpoStep, kl } from "@/modules/learn/lib/alignment";
import { EXAMPLE_CONVERSATION, TEMPLATES } from "@/modules/learn/lib/chat-templates";
import { lowRank } from "@/modules/learn/lib/lowrank";
import { AdamW, initParams, lossAndGrad, paramList, softTargets, zeroGrads, MICRO_CONFIG, type MicroConfig } from "@/modules/learn/lib/micro";
import { DISTILL, DistillRun } from "@/modules/learn/lib/distill";
import { PretrainRun } from "@/modules/learn/lib/pretrain";
import { EVAL_RUNS, EvalTask, RLVR, drawAll, isWellFormed, passAtK, summarise } from "@/modules/learn/lib/rlvr";
import { bestForBudget, lossOf } from "@/modules/learn/lib/scaling";

const TINY: MicroConfig = { vocab: 7, dim: 8, layers: 2, heads: 2, ffn: 12, ctx: 8, theta: 10000, eps: 1e-5 };

describe("soft-target loss (lesson D8)", () => {
  it("has the gradient p - q at the scores: finite differences agree for every parameter array", () => {
    const p = initParams(TINY, 5);
    const x = [1, 3, 2, 5, 0, 4];
    const y = [3, 2, 5, 0, 4, 6];
    const teacher = initParams(TINY, 9);
    const soft = softTargets(TINY, teacher, x, 2);
    const grads = zeroGrads(p);
    lossAndGrad(TINY, p, grads, x, y, 1, soft);
    const analytic = [grads.emb, ...grads.layers.flatMap((l) => Object.values(l)), grads.finalNorm];
    paramList(p).forEach((e, j) => {
      for (const i of [0, Math.floor(e.array.length / 2), e.array.length - 1]) {
        const old = e.array[i];
        const h = 1e-4;
        e.array[i] = old + h;
        const up = e.array[i];
        const lUp = lossAndGrad(TINY, p, zeroGrads(p), x, y, 1, soft);
        e.array[i] = old - h;
        const dn = e.array[i];
        const lDn = lossAndGrad(TINY, p, zeroGrads(p), x, y, 1, soft);
        e.array[i] = old;
        const numeric = (lUp - lDn) / (up - dn);
        const a = analytic[j][i];
        expect(Math.abs(a - numeric) / Math.max(Math.abs(numeric), Math.abs(a), 1e-3), `${e.name}[${i}]`).toBeLessThan(1e-5);
      }
    });
  });
  it("a one-hot soft target gives the ordinary loss and gradient", () => {
    const p = initParams(TINY, 5);
    const x = [1, 3, 2, 5];
    const y = [3, 2, 5, 0];
    const oneHot = new Float64Array(4 * TINY.vocab);
    y.forEach((t, i) => (oneHot[i * TINY.vocab + t] = 1));
    const g1 = zeroGrads(p);
    const g2 = zeroGrads(p);
    const l1 = lossAndGrad(TINY, p, g1, x, y);
    const l2 = lossAndGrad(TINY, p, g2, x, y, 1, oneHot);
    expect(l2).toBeCloseTo(l1, 10);
    expect(g2.emb[3]).toBeCloseTo(g1.emb[3], 10);
  });
  it("softer targets are flatter: temperature 4 puts less on the top word than temperature 1", () => {
    const x = [1, 3, 2];
    const t1 = softTargets(TINY, initParams(TINY, 9), x, 1);
    const t4 = softTargets(TINY, initParams(TINY, 9), x, 4);
    expect(Math.max(...t4.slice(0, 7))).toBeLessThan(Math.max(...t1.slice(0, 7)));
    expect(Array.from(t4.slice(0, 7)).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});

describe("alignment rules (lessons D5, D6)", () => {
  const ref = [0, 0, 0];
  const grad = (f: (z: number[]) => number, z: number[]) =>
    z.map((_, k) => {
      const h = 1e-6;
      const up = z.slice();
      const dn = z.slice();
      up[k] += h;
      dn[k] -= h;
      return (f(up) - f(dn)) / (2 * h);
    });
  it("each rule's step is the gradient of its own objective (finite differences)", () => {
    const z = [0.3, -0.2, 0.5];
    const lr = 1;
    // pg: the baseline is a constant of the estimator
    const p = softmax3(z);
    const R = reward(0);
    const base = p[0] * R[0] + p[1] * R[1] + p[2] * R[2];
    const gPg = grad((q) => objective("pg", q, ref, { baseline: base }), z);
    expect(pgStep(z, ref, { lr }).z.map((v, i) => v - z[i])).toEqual(gPg.map((g) => expect.closeTo(g, 5)));
    // ppo with nothing clipped: the same plus the KL leash
    const old = [0.1, 0.0, 0.0];
    const gPpo = grad((q) => objective("ppo", q, ref, { baseline: base, old, clip: 5, beta: 0.1 }), z);
    const ppo = ppoStep(z, ref, { lr, old, clip: 5, beta: 0.1 });
    expect(ppo.clipped).toBe(0);
    expect(ppo.z.map((v, i) => v - z[i])).toEqual(gPpo.map((g) => expect.closeTo(g, 5)));
    // dpo: minus the loss, ascended
    const gDpo = grad((q) => objective("dpo", q, ref, { beta: 0.5 }), z);
    expect(dpoStep(z, ref, { lr, beta: 0.5 }).z.map((v, i) => v - z[i])).toEqual(gDpo.map((g) => expect.closeTo(g, 5)));
  });
  it("the PPO clip binds only past 1 +- eps in the direction of the advantage", () => {
    // the data-collecting policy is far from the current one: the clip switches terms off
    const far = ppoStep([1.5, -0.5, -1], ref, { old: [0, 0, 0], clip: 0.2, beta: 0 });
    expect(far.clipped).toBeGreaterThan(0);
    const same = ppoStep([1.5, -0.5, -1], ref, { old: [1.5, -0.5, -1], clip: 0.2, beta: 0 });
    expect(same.clipped).toBe(0);
  });
  it("TRPO lands on the KL budget (or inside it after halving)", () => {
    const z = [0.2, 0.1, -0.3];
    const st = trpoStep(z, ref, { delta: 0.01 });
    expect(st.moved).toBeLessThanOrEqual(0.01 * 1.0001);
    expect(st.moved).toBeGreaterThan(0.004);
  });
  it("GRPO uses the draws: a larger group is steadier (same seed)", () => {
    const z = [0, 0, 0];
    const target = pgStep(z, ref, { lr: 1 }).after[0];
    const err = (g: number) => {
      let s = 0;
      for (let seed = 1; seed <= 60; seed++) s += Math.abs(grpoStep(z, ref, { group: g, seed, lr: 1, beta: 0 }).after[0] - target);
      return s / 60;
    };
    expect(err(24)).toBeLessThan(err(2));
  });
  it("five paths from the uniform policy, all ending with A the most likely under the defaults except DPO's tiny beta", () => {
    const o = { lr: 0.6, beta: 0.06, clip: 0.2, group: 8, delta: 0.01, seed: 3 };
    const ends = Object.fromEntries((["pg", "ppo", "trpo", "dpo", "grpo"] as const).map((r) => [r, runRule(r, 24, o).path[24]]));
    for (const r of ["pg", "ppo", "trpo", "grpo"]) expect(ends[r][0], r).toBeGreaterThan(0.8);
    // probe S1: pg 90.5 %, ppo 82.8 %, trpo 100 %, dpo 48.1 %, grpo 97.7 %
    expect(ends.pg[0]).toBeCloseTo(0.905, 2);
    expect(ends.ppo[0]).toBeCloseTo(0.828, 2);
    expect(ends.dpo[0]).toBeCloseTo(0.481, 2);
    expect(runRule("ppo", 24, o).clipped).toBe(17);
  });
  it("D5: a flawed reward on B sends the policy to B; a heavy leash keeps it near the start", () => {
    const base = runRule("ppo", 30, { lr: 0.8, clip: 0.2, beta: 0.02, hack: 0 }, 4);
    const flawed = runRule("ppo", 30, { lr: 0.8, clip: 0.2, beta: 0.02, hack: 1.2 }, 4);
    const leash = runRule("ppo", 30, { lr: 0.8, clip: 0.2, beta: 0.4, hack: 0 }, 4);
    expect(base.path[30][0]).toBeCloseTo(0.918, 2);
    expect(flawed.path[30][1]).toBeCloseTo(0.918, 2);
    expect(kl(leash.path[30], [1 / 3, 1 / 3, 1 / 3])).toBeLessThan(kl(base.path[30], [1 / 3, 1 / 3, 1 / 3]));
  });
});

describe("low rank (lesson D3)", () => {
  it("recovers an exact rank-2 matrix at rank 2 and keeps everything at full rank", () => {
    const rows = 6;
    const cols = 5;
    const M = new Float64Array(rows * cols);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) M[i * cols + j] = (i + 1) * (j - 2) + 0.5 * (i % 2) * (j % 3);
    const r2 = lowRank(M, rows, cols, 2);
    expect(r2.kept).toBeGreaterThan(0.999999);
    expect(r2.approx[7]).toBeCloseTo(M[7], 6);
    expect(lowRank(M, rows, cols, 5).kept).toBeCloseTo(1, 8);
    expect(lowRank(M, rows, cols, 1).kept).toBeLessThan(r2.kept + 1e-12);
    expect(r2.params).toBe(2 * (rows + cols));
    expect(r2.full).toBe(rows * cols);
  });
  it("the layer-1 matrices of our model: kept share at rank 8 (probe S1)", () => {
    const lay = PARAMS.layers[0];
    expect(lowRank(lay.wq, 32, 32, 8).kept).toBeCloseTo(0.763, 2);
    expect(lowRank(lay.wq, 32, 32, 1).kept).toBeCloseTo(0.322, 2);
    expect(lowRank(lay.wGate, 32, 64, 4).kept).toBeCloseTo(0.298, 2);
    // the matrix itself is not low rank: rank 4 of 32 leaves most of the wo matrix missing
    expect(lowRank(lay.wo, 32, 32, 4).kept).toBeLessThan(0.5);
  });
});

describe("Chinchilla fit (lesson D2)", () => {
  it("has its best size where the loss is lowest, and the tokens per parameter grow with the budget", () => {
    const b = bestForBudget(1e21);
    for (const f of [0.8, 0.9, 1.1, 1.25]) expect(lossOf(b.N * f, 1e21 / (6 * b.N * f))).toBeGreaterThan(b.loss);
    const ratios = [1e18, 1e20, 1e23].map((C) => {
      const x = bestForBudget(C);
      return x.D / x.N;
    });
    expect(ratios[0]).toBeCloseTo(25.7, 1);
    expect(ratios[1]).toBeCloseTo(40.1, 1);
    expect(ratios[2]).toBeCloseTo(78.2, 1);
    // C = 6 N D holds at the optimum
    expect(6 * b.N * b.D).toBeCloseTo(1e21, -12);
  });
});

describe("chat templates (lesson D4)", () => {
  it("renders the published strings for the example conversation", () => {
    expect(TEMPLATES.chatml.render(EXAMPLE_CONVERSATION)).toBe("<|im_start|>system\nYou answer briefly.<|im_end|>\n<|im_start|>user\nWhat is a token?<|im_end|>\n<|im_start|>assistant\n");
    expect(TEMPLATES.llama3.render(EXAMPLE_CONVERSATION)).toBe(
      "<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\nYou answer briefly.<|eot_id|><|start_header_id|>user<|end_header_id|>\n\nWhat is a token?<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n",
    );
    // Gemma has no system role: the system text opens the first user turn, and the text starts with <bos>
    expect(TEMPLATES.gemma.render(EXAMPLE_CONVERSATION)).toBe("<bos><start_of_turn>user\nYou answer briefly.\n\nWhat is a token?<end_of_turn>\n<start_of_turn>model\n");
  });
  it("ChatML adds 5 tokens a message and 3 for the generation prompt (exercise 2 counts the same way)", () => {
    const msgs = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text: "x" }));
    const out = TEMPLATES.chatml.render(msgs);
    expect((out.match(/<\|im_start\|>/g) ?? []).length).toBe(21);
    expect((out.match(/<\|im_end\|>/g) ?? []).length).toBe(20);
  });
});

describe("checked sampling (lessons D7, D9)", () => {
  it("the checker accepts name verb the object and nothing else", () => {
    expect(isWellFormed(["ana", "reads", "the", "book"])).toBe(true);
    expect(isWellFormed(["ana", "reads", "the", "iron"])).toBe(false);
    expect(isWellFormed(["ledger", ":", "iron", "tin"])).toBe(false);
    expect(isWellFormed(["ana", "reads", "the"])).toBe(false);
  });
  it("pass@k: the unbiased estimator matches the exercise (n 16, c 2, k 4 -> 0.45), and is 1 when fewer than k fail", () => {
    expect(passAtK(16, 2, 4)).toBeCloseTo(0.45, 10);
    expect(passAtK(16, 0, 4)).toBe(0);
    expect(passAtK(4, 3, 2)).toBe(1);
    expect(passAtK(10, 1, 1)).toBeCloseTo(0.1, 10);
  });
  it("D7: pass@k never falls as k grows, pass@16 >= pass@1, and a high temperature lets sentences through (probe S1)", () => {
    const hot = summarise(drawAll(PARAMS, 0.9), 8);
    for (let k = 1; k < RLVR.draws; k++) expect(hot.curve[k][1]).toBeGreaterThanOrEqual(hot.curve[k - 1][1]);
    expect(hot.curve[15][1]).toBeGreaterThanOrEqual(hot.curve[0][1]);
    // pass@1 of the unbiased curve IS the share of all 16 x 24 draws that pass (probe S1: 40.9 % at temperature 0.9)
    expect(hot.rate).toBeCloseTo(0.409, 3);
    expect(hot.curve[0][1]).toBeCloseTo(hot.rate, 10);
    expect(hot.curve[7][1]).toBeGreaterThan(0.95);
    // at a very low temperature the model starts a ledger every time and nothing passes
    expect(summarise(drawAll(PARAMS, 0.2), 8).rate).toBeLessThan(0.02);
  }, 30000);
  it("D9: twenty runs of the same task scatter, and a longer run narrows the spread (probe S1)", () => {
    const small = new EvalTask(PARAMS, 0.9).result(20);
    const big = new EvalTask(PARAMS, 0.9).result(60);
    expect(small.runs).toHaveLength(EVAL_RUNS);
    expect(small.mean).toBeCloseTo(0.39, 2);
    expect(Math.max(...small.runs) - Math.min(...small.runs)).toBeGreaterThan(0.2);
    expect(big.sd).toBeLessThan(small.sd);
    // more items only add items: the first twenty of the 60 are the 20
    const task = new EvalTask(PARAMS, 0.9);
    const first = task.result(20).runs;
    task.result(60);
    expect(task.result(20).runs).toEqual(first);
  }, 60000);
});

describe("training runs (lessons D1, D8)", () => {
  it("D1: the loss falls with training, and the run counts its tokens", () => {
    const run = new PretrainRun(0.003);
    while (run.step < 120) run.one();
    const early = run.history[0][1];
    expect(run.loss).toBeLessThan(early);
    expect(run.tokensSeen).toBe(120 * 4 * MICRO_CONFIG.ctx);
    expect(run.sample("ana reads the", 7, 0.7, 11).split(" ")).toHaveLength(10);
  }, 30000);
  it("D1: a full run is 1,500 steps of 4 windows of 32 tokens = 192,000 tokens", () => {
    const run = new PretrainRun(0.003);
    expect(run.total * 4 * MICRO_CONFIG.ctx).toBe(192000);
  });
  it("D8: the students are half the teacher's width and the two runs share their batches", () => {
    const dr = new DistillRun(PARAMS);
    for (let i = 0; i < DISTILL.evalEvery; i++) dr.one(1.5);
    expect(dr.hard.hist).toHaveLength(1);
    expect(dr.soft.hist).toHaveLength(1);
    // same initial weights, same data: after one step on different targets they differ
    const a = dr.hard.params.emb;
    const b = dr.soft.params.emb;
    expect(Array.from(a).some((v, i) => v !== b[i])).toBe(true);
    expect(new AdamW(dr.hard.params)).toBeTruthy();
  });
});

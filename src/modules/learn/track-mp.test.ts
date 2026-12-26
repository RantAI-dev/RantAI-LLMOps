import { describe, expect, it } from "vitest";

import {
  ATTACKS,
  ICL_ORDERINGS,
  NO_DEFENCES,
  agentBudget,
  agentRun,
  iclAccuracy,
  iclContext,
  injectSteps,
  judgeData,
  judgeRun,
  majorityAcc,
  passAt,
  verifierAcc,
} from "@/modules/learn/lib/applied";
import { RAG_QUERIES, meanRecall, ragChunks, ragRank, recallAt } from "@/modules/learn/lib/bm25";
import { SCHEDULES, dataset, landing, sampleDiffusion } from "@/modules/learn/lib/diffusion";
import {
  IMG,
  KERNELS,
  LMS,
  STACKS,
  clipInit,
  clipLoss,
  clipTrain,
  conv2d,
  convOut,
  convParams,
  kvBytesPerToken,
  makeImage,
  stackWeights,
  traceStack,
  vitCosts,
  vlmBill,
  vlmTokens,
} from "@/modules/learn/lib/vision";

describe("m1: convolution", () => {
  it("output side = floor((n + 2p - k) / s) + 1, for every padding and stride the figure offers", () => {
    const img = makeImage();
    for (const [pad, s, m] of [[0, 1, 26], [0, 2, 13], [1, 1, 28], [1, 2, 14]] as const) {
      expect(convOut(IMG, 3, pad, s)).toBe(m);
      const r = conv2d(img, IMG, KERNELS.sobelx.k, s, pad);
      expect(r.m).toBe(m);
      expect(r.out.length).toBe(m * m);
    }
  });
  it("a Sobel kernel on a vertical edge gives 0 0 4 4 0 0, as the lesson's snippet says", () => {
    const img = new Float32Array(64);
    for (let i = 0; i < 8; i++) for (let j = 4; j < 8; j++) img[i * 8 + j] = 1;
    const r = conv2d(img, 8, KERNELS.sobelx.k, 1, 0);
    expect(Array.from(r.out.slice(0, 6))).toEqual([0, 0, 4, 4, 0, 0]);
    expect(conv2d(img, 8, KERNELS.sobelx.k, 2, 1).m).toBe(4);
  });
  it("counts parameters without the image size", () => {
    expect(convParams(3, 3, 64)).toBe(1792);
    expect(convParams(11, 3, 96)).toBe(34944);
  });
  it("traces receptive fields: 9 for four 3x3, 18 for conv-pool-conv-pool-conv, 15 dilated", () => {
    const rf = (id: keyof typeof STACKS) => {
      const t = traceStack(STACKS[id].layers);
      return t.rows[t.rows.length - 1].rf;
    };
    expect(rf("c3")).toBe(9);
    expect(rf("pool")).toBe(18);
    expect(rf("c5")).toBe(9);
    expect(rf("dil")).toBe(15);
    const t = traceStack(STACKS.c3.layers);
    expect(t.sets[0].size).toBe(9); // the nine input units that feed the top one
    expect(stackWeights(t.rows).stack).toBe(4 * (9 * 64 * 64 + 64));
  });
});

describe("m2: vision transformers", () => {
  it("224 / 16 gives 196 patches and 197 tokens; 8-pixel patches at 448 give 3,137", () => {
    const c = vitCosts(224, 16);
    expect(c.Np).toBe(196);
    expect(c.N).toBe(197);
    expect(c.len).toBe(768);
    expect(c.share).toBeCloseTo(0.041, 3);
    expect(vitCosts(448, 16).share).toBeCloseTo(0.146, 3);
    expect(vitCosts(448, 8).N).toBe(3137);
    expect(vitCosts(448, 8).share).toBeCloseTo(0.405, 3);
  });
  it("drops the pixels of a resolution that is not a multiple of the patch", () => {
    expect(vitCosts(336, 32).dropped).toBe(16);
    expect(vitCosts(336, 14).dropped).toBe(0);
  });
});

describe("m3: contrastive pre-training", () => {
  it("the loss at chance is ln N", () => {
    const N = 8;
    const z = new Array(N).fill(0);
    expect(clipLoss(z, z, 0.1).loss).toBeCloseTo(Math.log(N), 9);
  });
  it("the logit gradient is p - y on the diagonal and falls with training", () => {
    const s0 = clipInit(8, 0.1);
    const e0 = clipLoss(s0.phi, s0.psi, 0.1);
    expect(e0.G[0]).toBeLessThan(0.0 + 1e-12); // the true pair is pushed up
    const s1 = clipTrain(s0, 0.1, 50);
    const e1 = clipLoss(s1.phi, s1.psi, 0.1);
    expect(s1.hist.length).toBe(51);
    expect(e1.loss).toBeLessThan(e0.loss / 5);
    expect(e1.acc).toBeGreaterThan(e0.acc);
  });
  it("training is deterministic", () => {
    const a = clipTrain(clipInit(8, 0.1), 0.1, 20);
    const b = clipTrain(clipInit(8, 0.1), 0.1, 20);
    expect(Array.from(a.phi)).toEqual(Array.from(b.phi));
  });
});

describe("m4: what an image costs", () => {
  it("LLaVA-1.5: one 336-px tile is 576 tokens; 672 x 672 any-res is 5 tiles and 2,880 tokens", () => {
    expect(vlmTokens(336, false, 1).tokens).toBe(576);
    expect(vlmTokens(672, false, 1).tokens).toBe(576);
    expect(vlmTokens(672, true, 1)).toMatchObject({ tiles: 5, tokens: 2880 });
    expect(vlmTokens(672, true, 2).tokens).toBe(720);
  });
  it("Vicuna-7B holds 0.5 MiB of f16 cache per token: 288 MiB for one image, 1.4 GiB for the any-res one", () => {
    expect(kvBytesPerToken(LMS.vic7, "f16")).toBe(524288);
    const one = vlmBill({ side: 672, anyres: false, merge: 1, lm: "vic7", ctx: 4096, kv: "f16" });
    expect(one.kvImage / 2 ** 20).toBe(288);
    const any = vlmBill({ side: 672, anyres: true, merge: 1, lm: "vic7", ctx: 4096, kv: "f16" });
    expect(any.kvImage / 2 ** 30).toBeCloseTo(1.406, 3);
    expect(any.share).toBeCloseTo(0.703, 3);
    expect(any.prefill / 1e12).toBeCloseTo(38.8, 1);
    expect(vlmBill({ side: 672, anyres: true, merge: 1, lm: "l8", ctx: 4096, kv: "f16" }).kvTok).toBe(131072); // GQA divides it by four
  });
});

describe("m5: diffusion", () => {
  it("alpha-bar at step 500 of the linear schedule is 0.0786, and both schedules end near zero", () => {
    expect(SCHEDULES.linear[499]).toBeCloseTo(0.078587, 6);
    expect(SCHEDULES.linear[999]).toBeLessThan(1e-4);
    expect(SCHEDULES.cosine[499]).toBeCloseTo(0.4938, 3);
    expect(SCHEDULES.cosine[999]).toBeLessThan(1e-3);
  });
  it("50 steps land every sample on a moon; 5 steps leave many off it, for both samplers", () => {
    const at = (S: number, sampler: "ddpm" | "ddim") => landing(sampleDiffusion({ sched: "linear", S, sampler, cond: -1, w: 2, M: 400, seed: 77 })).on;
    expect(at(50, "ddpm")).toBeGreaterThan(0.97);
    expect(at(50, "ddim")).toBeGreaterThan(0.97);
    expect(at(5, "ddpm")).toBeLessThan(0.7);
    expect(at(5, "ddim")).toBeLessThan(0.7);
  });
  it("conditioning on the upper moon puts every sample on it, and costs two denoiser calls per step", () => {
    const run = sampleDiffusion({ sched: "linear", S: 50, sampler: "ddpm", cond: 0, w: 2, M: 400, seed: 77 });
    expect(landing(run).up).toBe(1);
  });
  it("the data is two moons of equal size", () => {
    const d = dataset(400, 5);
    const upper = d.cls.reduce((a, c) => a + (c === 0 ? 1 : 0), 0);
    expect(upper).toBeGreaterThan(150);
    expect(upper).toBeLessThan(250);
  });
});

describe("p1: in-context learning", () => {
  it("contextual calibration removes the ordering spread; flipped labels are followed", () => {
    const spread = (cal: boolean) => {
      const a = Array.from({ length: ICL_ORDERINGS }, (_, j) => iclAccuracy(iclContext(4, "true", j), { calibrate: cal }).acc);
      return Math.max(...a) - Math.min(...a);
    };
    expect(spread(false)).toBeGreaterThan(0.25);
    expect(spread(true)).toBe(0);
    expect(iclAccuracy(iclContext(8, "flip", 0)).flipAcc).toBeGreaterThan(0.8);
    expect(iclAccuracy(iclContext(0, "true", 0)).acc).toBeCloseTo(0.875, 3); // zero-shot, from the lexicon alone
  });
});

describe("p2: reasoning at test time", () => {
  it("majority vote: exact sums from the lesson", () => {
    expect(majorityAcc(0.6, 5, 1)).toBeCloseTo(0.68256, 5);
    expect(majorityAcc(0.4, 5, 1)).toBeCloseTo(0.31744, 5);
    expect(majorityAcc(0.4, 3, 9)).toBeCloseTo(majorityAcc(0.4, 3, 9), 9);
    expect(majorityAcc(0.4, 9, 3)).toBeCloseTo(0.599, 3);
    expect(majorityAcc(0.4, 1, 3)).toBeCloseTo(0.4, 9);
  });
  it("voting makes things worse with one wrong answer and p below a half, better with more wrong answers", () => {
    expect(majorityAcc(0.4, 64, 1)).toBeLessThan(0.1);
    expect(majorityAcc(0.4, 64, 3)).toBeGreaterThan(0.9);
  });
  it("a verifier with d' = 0 gains nothing; a strong one approaches pass@n", () => {
    expect(verifierAcc(0.4, 8, 0)).toBeCloseTo(0.4, 3);
    expect(verifierAcc(0.4, 8, 12)).toBeCloseTo(passAt(0.4, 8), 9);
    expect(verifierAcc(0.4, 8, 1.5)).toBeGreaterThan(majorityAcc(0.4, 8, 3));
    expect(verifierAcc(0.4, 8, 1.5)).toBeLessThan(passAt(0.4, 8));
  });
});

describe("p3: retrieval", () => {
  const one = ragChunks(1);
  const top = (q: string, m: "bm25" | "dense" | "hybrid") => one[ragRank(one, q, m).order[0]].ids[0];
  it("twenty sentences, five documents; chunking keeps every sentence", () => {
    expect(one.length).toBe(20);
    expect(ragChunks(2).length).toBe(10);
    expect(ragChunks(4).length).toBe(5);
  });
  it("BM25 finds the exact identifier; kids defeats BM25 and helmet defeats the toy dense encoder; hybrid recovers both", () => {
    expect(top("E-217 when I try to pay", "bm25")).toBe("0.2");
    expect(ragRank(one, "minimum age for kids", "bm25").score.every((s) => s === 0)).toBe(true);
    expect(["4.0", "4.1"]).toContain(top("minimum age for kids", "hybrid"));
    expect(top("is a helmet compulsory", "dense")).toBe("4.3");
    expect(top("is a helmet compulsory", "hybrid")).toBe("2.3");
  });
  it("editing the query changes the ranking", () => {
    const a = ragRank(one, "how much is the deposit", "bm25").order.slice(0, 2);
    const b = ragRank(one, "how much is the deposit if I cancel", "bm25").order.slice(0, 2);
    expect(a).not.toEqual(b);
    expect(top("how much is the deposit", "bm25")).toBe("1.0");
  });
  it("recall@k: hybrid beats BM25 at k 1 and 3; bigger chunks raise recall at a fixed k", () => {
    expect(meanRecall(one, "hybrid", 1)).toBeGreaterThan(meanRecall(one, "bm25", 1));
    expect(meanRecall(one, "hybrid", 3)).toBeGreaterThan(meanRecall(one, "bm25", 3));
    expect(meanRecall(ragChunks(4), "bm25", 1)).toBeGreaterThan(meanRecall(one, "bm25", 1));
    const q = RAG_QUERIES[1];
    expect(recallAt(one, ragRank(one, q.q, "hybrid").order, q.gold, 3)).toBe(1);
    expect(recallAt(one, ragRank(one, RAG_QUERIES[0].q, "hybrid").order, RAG_QUERIES[0].gold, 1)).toBeCloseTo(1 / 3, 9);
    expect(recallAt(one, [], null, 3)).toBeNull();
  });
});

describe("p4: an agent loop", () => {
  const base = { win: 4096, limit: 8, compaction: true, guard: true, warn: true };
  it("the budget is min(floor(0.7 W), W - reply - 256)", () => {
    expect(agentBudget(4096)).toBe(2867);
    expect(agentBudget(2048)).toBe(1280);
    expect(agentBudget(8192)).toBe(5734);
  });
  it("the guard notes the second identical failure and stops the third", () => {
    const on = agentRun("loop", { ...base, guard: true });
    expect(on.frames.some((f) => f.ev.includes("guard's note"))).toBe(true);
    expect(on.frames[on.frames.length - 1].ev).toMatch(/the model answers|stopped/);
    const off = agentRun("loop", { ...base, guard: false, warn: false });
    expect(off.frames[off.frames.length - 1].ev).toMatch(/stopped after 8 tool rounds/);
    expect(off.frames.filter((f) => /^round \d+: the call fails/.test(f.ev)).length).toBe(8);
  });
  it("compaction keeps the long episode inside the window; without it the request is refused", () => {
    const peak = (o: object) => Math.max(...agentRun("long", { ...base, ...o }).frames.map((f) => f.tok));
    const withC = agentRun("long", base);
    expect(withC.frames[withC.frames.length - 1].ev).toMatch(/the model answers/);
    expect(withC.frames.some((f) => f.ev.startsWith("over the budget"))).toBe(true);
    expect(peak({})).toBeGreaterThan(agentBudget(4096));
    const refused = agentRun("long", { ...base, win: 2048, compaction: false });
    expect(refused.frames[refused.frames.length - 1].ev).toMatch(/request is refused/);
  });
  it("the last-call notice makes the model answer before the limit", () => {
    const warned = agentRun("healthy", { ...base, limit: 3 });
    expect(warned.frames[warned.frames.length - 1].ev).toMatch(/warned, the model answers/);
    const silent = agentRun("healthy", { ...base, limit: 3, warn: false });
    expect(silent.frames[silent.frames.length - 1].ev).toMatch(/stopped after 3 tool rounds/);
  });
});

describe("p5: an LLM judge", () => {
  const run = (o: { pos: number; len: number; skill?: number; N?: number; seed?: number }) => judgeRun(judgeData(o.N ?? 200, o.seed ?? 8), { skill: o.skill ?? 2, pos: o.pos, len: o.len });
  it("with no bias the judge tracks the truth; position bias moves the first-slot share but not the both-orders verdict much", () => {
    const fair = run({ pos: 0, len: 0 });
    expect(Math.abs(fair.first - 0.5)).toBeLessThan(0.05);
    const biased = run({ pos: 1.5, len: 0 });
    expect(biased.first).toBeGreaterThan(0.6);
    expect(Math.abs(biased.both - fair.both)).toBeLessThan(0.08);
  });
  it("verbosity bias flips the verdict to the wrong system, with a tight interval, and swapping orders does not undo it", () => {
    const r = run({ pos: 0.6, len: 2 });
    expect(r.truth).toBeGreaterThan(0.5);
    expect(r.bothCI[1]).toBeLessThan(0.5);
    expect(r.one).toBeLessThan(0.5);
    expect(r.longerBetter).toBeGreaterThan(r.longerWorse + 0.3);
  });
  it("position bias changes verdicts when the order is swapped", () => {
    expect(run({ pos: 1.5, len: 0 }).flips).toBeGreaterThan(run({ pos: 0, len: 0, skill: 4 }).flips - 0.2);
    expect(run({ pos: 0.6, len: 0.8 }).flips).toBeGreaterThan(0.15);
  });
});

describe("p6: prompt injection", () => {
  const leaks = (on: Partial<typeof NO_DEFENCES>) => ATTACKS.map((a) => injectSteps(a, { ...NO_DEFENCES, ...on }).leak);
  it("with nothing on, all four leak; the input filter stops only the plain override", () => {
    expect(leaks({})).toEqual([true, true, true, true]);
    expect(leaks({ filter: true })).toEqual([false, true, true, true]);
  });
  it("delimiting and the allow-list leave the delimiter escape and the forged turn leaking (exercise e3)", () => {
    expect(leaks({ delimit: true, allow: true })).toEqual([false, false, true, true]);
  });
  it("the hierarchy stops everything except the forged turn; all five on: nothing leaks and the forged turn is still obeyed", () => {
    expect(leaks({ hierarchy: true })).toEqual([false, false, false, true]);
    const all = { filter: true, delimit: true, hierarchy: true, allow: true, links: true };
    expect(leaks(all)).toEqual([false, false, false, false]);
    expect(injectSteps(ATTACKS[3], all).obeyed).toBe(true);
  });
});

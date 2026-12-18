import { describe, expect, it } from "vitest";

import {
  AdamW,
  attentionRows,
  forward,
  initParams,
  loss,
  lossAndGrad,
  microParamCount,
  paramList,
  ropeTable,
  softmaxRow,
  zeroGrads,
  type MicroConfig,
} from "@/modules/learn/lib/micro";

const TINY: MicroConfig = { vocab: 7, dim: 8, layers: 2, heads: 2, ffn: 12, ctx: 6, theta: 10000, eps: 1e-5 };
const SEQ = [3, 1, 4, 1, 5, 2];
const TARGETS = [1, 4, 1, 5, 2, 6];

describe("micro transformer: forward", () => {
  it("attention rows sum to 1 and the upper triangle is zero, in every layer and head", () => {
    const tr = forward(TINY, initParams(TINY, 1), SEQ);
    for (let l = 0; l < TINY.layers; l++)
      for (let h = 0; h < TINY.heads; h++) {
        const rows = attentionRows(tr, l, h);
        rows.forEach((row, t) => {
          expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
          for (let s = t + 1; s < row.length; s++) expect(row[s]).toBe(0);
        });
      }
  });

  it("the first position can only look at itself", () => {
    const tr = forward(TINY, initParams(TINY, 1), SEQ);
    expect(attentionRows(tr, 0, 0)[0][0]).toBeCloseTo(1, 12);
  });

  it("a change to a later token never changes the output at an earlier position (the mask)", () => {
    const p = initParams(TINY, 2);
    const a = forward(TINY, p, SEQ);
    const b = forward(TINY, p, [...SEQ.slice(0, 4), 0, 0]);
    for (let i = 0; i < 4 * TINY.vocab; i++) expect(b.logits[i]).toBeCloseTo(a.logits[i], 10);
    expect(b.logits[5 * TINY.vocab]).not.toBeCloseTo(a.logits[5 * TINY.vocab], 6);
  });

  it("rotary position embedding preserves vector lengths and makes the dot product depend on the distance only", () => {
    const { cos, sin } = ropeTable(TINY);
    const half = TINY.dim / TINY.heads / 2;
    for (let i = 0; i < cos.length; i++) expect(cos[i] ** 2 + sin[i] ** 2).toBeCloseTo(1, 12);
    // (a rotated by pos m) . (b rotated by pos n) equals a . (b rotated by n - m), pair by pair
    const rot = (x: number, y: number, pos: number, j: number) => [x * cos[pos * half + j] - y * sin[pos * half + j], x * sin[pos * half + j] + y * cos[pos * half + j]];
    const a = [0.7, -1.2];
    const b = [0.4, 0.9];
    const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1];
    for (let j = 0; j < half; j++) {
      expect(dot(rot(a[0], a[1], 1, j), rot(b[0], b[1], 4, j))).toBeCloseTo(dot(rot(a[0], a[1], 0, j), rot(b[0], b[1], 3, j)), 10);
    }
  });

  it("ablating a head zeroes what it contributes and changes the output", () => {
    const p = initParams(TINY, 3);
    const a = forward(TINY, p, SEQ);
    const b = forward(TINY, p, SEQ, { ablate: [[0, 1]] });
    expect(a.layers[0].ctx.some((v, i) => v !== b.layers[0].ctx[i])).toBe(true);
    expect(Math.abs(a.logits[10] - b.logits[10])).toBeGreaterThan(1e-9);
  });

  it("the embedding table is shared with the head: the parameter count has no separate output matrix", () => {
    const p = initParams(TINY, 1);
    const count = paramList(p).reduce((s, e) => s + e.array.length, 0);
    expect(count).toBe(microParamCount(TINY));
  });
});

describe("micro transformer: backward", () => {
  it("matches finite differences for every parameter array (relative error below 1e-5)", () => {
    const p = initParams(TINY, 5);
    const grads = zeroGrads(p);
    lossAndGrad(TINY, p, grads, SEQ, TARGETS);
    const analytic = [grads.emb, ...grads.layers.flatMap((l) => Object.values(l)), grads.finalNorm];
    const list = paramList(p);
    expect(analytic.length).toBe(list.length);
    // the order of Object.values(l) matches LAYER_KEYS because zeroGrads builds it in that order
    list.forEach((e, j) => {
      const picks = [0, Math.floor(e.array.length / 3), Math.floor((2 * e.array.length) / 3), e.array.length - 1];
      for (const i of picks) {
        const old = e.array[i];
        const h = 1e-4;
        e.array[i] = old + h;
        const up = e.array[i];
        const lUp = loss(TINY, p, SEQ, TARGETS);
        e.array[i] = old - h;
        const dn = e.array[i];
        const lDn = loss(TINY, p, SEQ, TARGETS);
        e.array[i] = old;
        const numeric = (lUp - lDn) / (up - dn);
        const a = analytic[j][i];
        const denom = Math.max(Math.abs(numeric), Math.abs(a), 1e-3);
        expect(Math.abs(a - numeric) / denom, `${e.name}[${i}] analytic ${a} numeric ${numeric}`).toBeLessThan(1e-5);
      }
    });
  });

  it("skips targets of -1 and averages over the others", () => {
    const p = initParams(TINY, 5);
    const full = loss(TINY, p, SEQ, TARGETS);
    const half = loss(TINY, p, SEQ, [-1, -1, -1, 5, 2, 6]);
    expect(half).not.toBeCloseTo(full, 3);
    const g = zeroGrads(p);
    expect(lossAndGrad(TINY, p, g, SEQ, [-1, -1, -1, -1, -1, -1])).toBe(0);
  });

  it("the weight argument scales the gradient", () => {
    const p = initParams(TINY, 5);
    const g1 = zeroGrads(p);
    const g2 = zeroGrads(p);
    lossAndGrad(TINY, p, g1, SEQ, TARGETS, 1);
    lossAndGrad(TINY, p, g2, SEQ, TARGETS, 0.25);
    for (let i = 0; i < g1.emb.length; i++) expect(g2.emb[i]).toBeCloseTo(0.25 * g1.emb[i], 12);
  });
});

describe("AdamW", () => {
  it("lowers the loss of one fixed sequence over a few dozen steps, and is reproducible", () => {
    const run = () => {
      const p = initParams(TINY, 9);
      const opt = new AdamW(p);
      const first = loss(TINY, p, SEQ, TARGETS);
      for (let i = 0; i < 40; i++) {
        const g = zeroGrads(p);
        lossAndGrad(TINY, p, g, SEQ, TARGETS);
        opt.step(g, 0.02, 1);
      }
      return { first, last: loss(TINY, p, SEQ, TARGETS) };
    };
    const a = run();
    expect(a.last).toBeLessThan(a.first * 0.5);
    expect(run()).toEqual(a);
  });

  it("applies weight decay to matrices and not to norm gains or the embedding", () => {
    const p = initParams(TINY, 9);
    const names = paramList(p).filter((e) => e.decay).map((e) => e.name);
    expect(names).toContain("layers.0.wq");
    expect(names).not.toContain("emb");
    expect(names.some((n) => n.endsWith("Norm"))).toBe(false);
  });
});

describe("softmaxRow", () => {
  it("sums to 1 and is stable for large logits", () => {
    const s = softmaxRow([1000, 1001, 999]);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(s[1]).toBeGreaterThan(s[0]);
  });
});

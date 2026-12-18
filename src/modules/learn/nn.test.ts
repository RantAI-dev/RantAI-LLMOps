import { describe, expect, it } from "vitest";

import { DATASETS, FEATURES, type DatasetName } from "@/modules/learn/lib/datasets2d";
import { Net } from "@/modules/learn/lib/nn";
import { makeRng } from "@/modules/learn/lib/rng";

describe("rng", () => {
  it("repeats for a seed, differs between seeds and stays in range", () => {
    const a = makeRng(5);
    const b = makeRng(5);
    const c = makeRng(6);
    const xs = Array.from({ length: 50 }, () => a.next());
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 50 }, () => c.next())).not.toEqual(xs);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
  it("draws roughly standard normal numbers and a permutation when shuffling", () => {
    const r = makeRng(1);
    const n = Array.from({ length: 20000 }, () => r.normal());
    const mean = n.reduce((s, v) => s + v, 0) / n.length;
    const sd = Math.sqrt(n.reduce((s, v) => s + (v - mean) ** 2, 0) / n.length);
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(sd - 1)).toBeLessThan(0.03);
    expect(r.shuffle([1, 2, 3, 4, 5, 6]).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("datasets2d", () => {
  for (const name of ["circle", "xor", "gauss", "spiral"] as DatasetName[]) {
    it(`${name}: n points inside the square, both classes, repeatable`, () => {
      const pts = DATASETS[name](200, 0.3, makeRng(3));
      expect(pts).toHaveLength(200);
      for (const p of pts) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(p.y)).toBeLessThanOrEqual(1);
      }
      const pos = pts.filter((p) => p.label === 1).length;
      expect(pos).toBeGreaterThan(60);
      expect(pos).toBeLessThan(140);
      expect(DATASETS[name](200, 0.3, makeRng(3))).toEqual(pts);
    });
  }
  it("circle without noise puts class +1 inside radius 0.4 and class -1 outside 0.65", () => {
    for (const p of DATASETS.circle(100, 0, makeRng(2))) {
      const r = Math.hypot(p.x, p.y);
      if (p.label === 1) expect(r).toBeLessThanOrEqual(0.401);
      else expect(r).toBeGreaterThanOrEqual(0.649);
    }
  });
  it("features: squares and the product follow x1, x2", () => {
    const p = { x: 0.5, y: -0.4 };
    expect(FEATURES.slice(0, 5).map((f) => f.f(p))).toEqual([0.5, -0.4, 0.25, 0.16000000000000003, -0.2]);
  });
});

describe("Net", () => {
  it("counts parameters of a 2-4-4-1 network as 37", () => {
    expect(new Net([2, 4, 4, 1]).paramCount()).toBe(37);
    expect(new Net([5, 4, 4, 1]).paramCount()).toBe(49);
  });
  for (const act of ["tanh", "relu", "sigmoid"] as const) {
    it(`${act}: backprop gradients match finite differences`, () => {
      const net = new Net([3, 4, 3, 1], { act, seed: 9 });
      const x = [0.3, -0.7, 0.5];
      const y = 1;
      const t = net.trace(x, y);
      const eps = 1e-6;
      for (let l = 0; l < net.layers; l++) {
        for (const i of [0, 1, net.W[l].length - 1]) {
          const w0 = net.W[l][i];
          net.W[l][i] = w0 + eps;
          const up = net.loss([x], [y]);
          net.W[l][i] = w0 - eps;
          const dn = net.loss([x], [y]);
          net.W[l][i] = w0;
          expect(t.gW[l][i], `${act} W${l}[${i}]`).toBeCloseTo((up - dn) / (2 * eps), 5);
        }
        const b0 = net.b[l][0];
        net.b[l][0] = b0 + eps;
        const up = net.loss([x], [y]);
        net.b[l][0] = b0 - eps;
        const dn = net.loss([x], [y]);
        net.b[l][0] = b0;
        expect(t.gb[l][0]).toBeCloseTo((up - dn) / (2 * eps), 5);
      }
    });
  }
  it("a fixed tiny network gives hand-checkable numbers", () => {
    const net = Net.fromWeights([2, 2, 1], [[0.5, -0.5, 0.25, 0.75], [1, -1]], [[0, 0], [0]]);
    const t = net.trace([1, 2], 1);
    expect(t.z[0][0]).toBeCloseTo(0.5 - 1, 12);
    expect(t.a[1][0]).toBeCloseTo(Math.tanh(-0.5), 12);
    expect(t.out).toBeCloseTo(Math.tanh(Math.tanh(-0.5) - Math.tanh(1.75)), 12);
  });
  it("trains the circle: loss falls a lot, and the result is the same for the same seed", () => {
    const run = () => {
      const rng = makeRng(4);
      const pts = DATASETS.circle(200, 0.1, rng);
      const X = pts.map((p) => FEATURES.slice(0, 2).map((f) => f.f(p)));
      const Y = pts.map((p) => p.label);
      const net = new Net([2, 4, 4, 1], { seed: 11 });
      const before = net.loss(X, Y);
      let last = 0;
      for (let e = 0; e < 300; e++) last = net.epoch(X, Y, rng, { lr: 0.06, optim: "sgd", batch: 10 });
      return { before, after: net.loss(X, Y), last };
    };
    const a = run();
    expect(a.after).toBeLessThan(a.before * 0.5);
    expect(run()).toEqual(a);
  });
  it("momentum and Adam also train", () => {
    for (const optim of ["momentum", "adam"] as const) {
      const rng = makeRng(8);
      const pts = DATASETS.xor(120, 0.05, rng);
      const X = pts.map((p) => [p.x, p.y, p.x * p.y]);
      const Y = pts.map((p) => p.label);
      const net = new Net([3, 4, 1], { seed: 2 });
      const before = net.loss(X, Y);
      for (let e = 0; e < 60; e++) net.epoch(X, Y, rng, { lr: optim === "adam" ? 0.02 : 0.01, optim, batch: 10 });
      expect(net.loss(X, Y), optim).toBeLessThan(before * 0.6);
    }
  });
});

import { DIAGNOSES, NOISE_SD, RUNS, runCurve } from "@/modules/learn/lib/curves";

describe("the loss-curve runs match their diagnoses", () => {
  const runs = RUNS.map((r) => ({ ...r, res: runCurve(r.cfg) }));
  const by = (d: string) => runs.find((r) => r.right === d)!.res;
  it("has one run per diagnosis", () => {
    expect(runs.map((r) => r.right).sort()).toEqual(DIAGNOSES.map((d) => d.id).sort());
  });
  it("lr-high: the training loss ends orders of magnitude above where it started", () => {
    const r = by("lr-high");
    expect(r.train[r.train.length - 1]).toBeGreaterThan(1000 * r.train[0]);
    expect(Math.min(...r.train)).toBeLessThan(r.train[0] / 3);
  });
  it("lr-low: still falling at the end, and far from the floor", () => {
    const r = by("lr-low");
    const n = r.train.length - 1;
    expect(r.train[n]).toBeLessThan(r.train[n - 20]);
    expect(r.train[n]).toBeGreaterThan(r.noiseFloor * 1.2);
  });
  it("overfit: training loss below the noise floor, held-out above its own minimum and above the floor", () => {
    const r = by("overfit");
    const n = r.train.length - 1;
    expect(r.train[n]).toBeLessThan(r.noiseFloor * 0.5);
    expect(r.held[n]).toBeGreaterThan(Math.min(...r.held) * 1.05);
    expect(r.held[n]).toBeGreaterThan(r.noiseFloor * 1.3);
  });
  it("bug: training barely moves and held-out ends above the starting guess", () => {
    const r = by("bug");
    const n = r.train.length - 1;
    expect(r.train[n]).toBeGreaterThan(0.7 * r.train[0]);
    expect(r.held[n]).toBeGreaterThan(1.2 * r.guess);
  });
  it("done: both curves end within 0.03 of the noise floor", () => {
    const r = by("done");
    const n = r.train.length - 1;
    expect(Math.abs(r.train[n] - r.noiseFloor)).toBeLessThan(0.03);
    expect(Math.abs(r.held[n] - r.noiseFloor)).toBeLessThan(0.03);
    expect(NOISE_SD ** 2).toBeCloseTo(0.1225, 6);
  });
});

import { GapModel } from "@/modules/learn/lib/gap";
import { DEFAULT_CONFIG, PlaygroundModel } from "@/modules/learn/lib/playground";

describe("the claims the lessons make about the figures", () => {
  const trainTo = (cfg: Partial<typeof DEFAULT_CONFIG>, epochs: number) => {
    const m = new PlaygroundModel({ ...DEFAULT_CONFIG, ...cfg });
    while (m.epoch < epochs) m.tick(0, 1);
    return m;
  };
  it("a3: the circle is learned within 150 epochs by the 2x4 default", () => {
    expect(trainTo({}, 150).trainLoss[150]).toBeLessThan(0.05);
  });
  it("a3: the spiral on x1, x2 alone stays unsolved after 1500 epochs by 2x4, while a wide net and the squares both get there by 2500 / 1500", () => {
    expect(trainTo({ data: "spiral" }, 1500).trainLoss[1500]).toBeGreaterThan(0.3);
    expect(trainTo({ data: "spiral", shape: "wide" }, 2500).trainLoss[2500]).toBeLessThan(0.05);
    expect(trainTo({ data: "spiral", feat: "squares" }, 1500).trainLoss[1500]).toBeLessThan(0.05);
  }, 60_000);
  it("a3: a rate of 0.3 makes the spiral's loss curve jump about; 0.005 on the circle crawls", () => {
    const jitter = (a: number[]) => a.slice(-100).reduce((s, v, i, arr) => (i ? s + Math.abs(v - arr[i - 1]) : s), 0) / 99;
    const hi = trainTo({ data: "spiral", shape: "wide", lr: 0.3 }, 600).trainLoss;
    const ok = trainTo({ data: "spiral", shape: "wide", lr: 0.06 }, 600).trainLoss;
    expect(jitter(hi)).toBeGreaterThan(3 * jitter(ok));
    expect(trainTo({ lr: 0.005 }, 100).trainLoss[100]).toBeGreaterThan(0.3);
  }, 60_000);
  it("a3: the held-out points are different points from the training ones, and half of the data", () => {
    const m = new PlaygroundModel(DEFAULT_CONFIG);
    expect(m.train).toHaveLength(150);
    expect(m.held).toHaveLength(150);
    expect(m.train.some((p) => m.held.includes(p))).toBe(false);
  });
  it("a7: the large network ends with the lower training loss and a held-out curve that climbs back; the small one's does not", () => {
    const g = new GapModel({ noise: 0.45, points: 100 });
    g.run(1500);
    const [small, large] = g.hist;
    const min = (a: number[]) => Math.min(...a);
    expect(large.train[1500]).toBeLessThan(small.train[1500]);
    expect(large.held[1500]).toBeGreaterThan(min(large.held) * 1.2);
    expect(small.held[1500]).toBeLessThan(min(small.held) * 1.1);
    expect(large.held[1500] - large.train[1500]).toBeGreaterThan(1.5 * (small.held[1500] - small.train[1500]));
  }, 60_000);
});

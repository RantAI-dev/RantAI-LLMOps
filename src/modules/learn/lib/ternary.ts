import { DATASETS, type DatasetName, type Point } from "@/modules/learn/lib/datasets2d";
import { Net } from "@/modules/learn/lib/nn";
import { makeRng, type Rng } from "@/modules/learn/lib/rng";

/*
 * Lesson G7: three networks on one problem. A full-precision one, the same trained weights rounded to -1, 0, +1 afterwards
 * (absolute-mean scale), and one trained with the rounding in the loop: the forward pass uses the rounded weights, the
 * gradient goes straight through to a full-precision "shadow" copy that is what actually learns (a straight-through estimator).
 */

/** Round to the nearest of -1, 0, +1 times the mean absolute weight. */
export function absmeanTernary(w: ArrayLike<number>): { q: Float64Array; scale: number } {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += Math.abs(w[i]);
  const scale = s / w.length + 1e-9;
  const q = new Float64Array(w.length);
  for (let i = 0; i < w.length; i++) q[i] = Math.max(-1, Math.min(1, Math.round(w[i] / scale))) * scale;
  return { q, scale };
}

/** How many of the weights land on each of the three values. */
export function ternaryShare(w: ArrayLike<number>): { minus: number; zero: number; plus: number; scale: number } {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += Math.abs(w[i]);
  const scale = s / w.length + 1e-9;
  const c = [0, 0, 0];
  for (let i = 0; i < w.length; i++) c[Math.max(-1, Math.min(1, Math.round(w[i] / scale))) + 1]++;
  return { minus: c[0] / w.length, zero: c[1] / w.length, plus: c[2] / w.length, scale };
}

/** A copy of a trained network with every weight matrix rounded to ternary (biases kept) and no retraining. */
export function ternarise(net: Net): Net {
  const copy = new Net(net.sizes, { act: net.act, seed: 1 });
  for (let l = 0; l < net.W.length; l++) {
    copy.W[l] = absmeanTernary(net.W[l]).q;
    copy.b[l] = Float64Array.from(net.b[l]);
  }
  return copy;
}

/** Fraction of points a network puts on the right side of zero. */
export function accuracy(net: Net, X: ArrayLike<number>[], Y: ArrayLike<number>): number {
  let ok = 0;
  for (let i = 0; i < X.length; i++) if (Math.sign(net.forward(X[i])) === Math.sign(Y[i])) ok++;
  return ok / X.length;
}

/** A network whose forward pass uses ternary weights and whose update goes to a full-precision shadow copy. */
export class TernaryNet {
  readonly net: Net;
  readonly shadow: Float64Array[];
  constructor(sizes: number[], seed: number) {
    this.net = new Net(sizes, { seed });
    this.shadow = this.net.W.map((w) => Float64Array.from(w));
    this.requantise();
  }
  requantise() {
    for (let l = 0; l < this.shadow.length; l++) this.net.W[l] = absmeanTernary(this.shadow[l]).q;
  }
  /** One plain-SGD step on a mini-batch: gradients come from the rounded weights, the update goes to the shadow. */
  step(X: ArrayLike<number>[], Y: ArrayLike<number>, idx: number[], lr: number) {
    const L = this.net.layers;
    const gW = this.shadow.map((w) => new Float64Array(w.length));
    const gb = this.net.b.map((v) => new Float64Array(v.length));
    for (const k of idx) {
      const t = this.net.trace(X[k], Y[k]);
      for (let l = 0; l < L; l++) {
        for (let i = 0; i < gW[l].length; i++) gW[l][i] += t.gW[l][i];
        for (let i = 0; i < gb[l].length; i++) gb[l][i] += t.gb[l][i];
      }
    }
    const f = lr / Math.max(1, idx.length);
    for (let l = 0; l < L; l++) {
      for (let i = 0; i < gW[l].length; i++) this.shadow[l][i] = Math.max(-1.6, Math.min(1.6, this.shadow[l][i] - f * gW[l][i]));
      for (let i = 0; i < gb[l].length; i++) this.net.b[l][i] -= f * gb[l][i];
    }
    this.requantise();
  }
}

export const TERNARY = { sizes: [2, 16, 16, 1], seed: 4, lr: 0.04, batch: 10, points: 260, noise: 0.2, dataSeed: 4 };
export type HistPoint = [number, number];

/** The three networks, the data and the accuracy history; `train` runs whole epochs. */
export class TernarySession {
  readonly pts: Point[];
  readonly X: number[][];
  readonly Y: number[];
  readonly full: Net;
  readonly tern: TernaryNet;
  rounded: Net;
  epoch = 0;
  hist: { full: HistPoint[]; rounded: HistPoint[]; tern: HistPoint[] } = { full: [], rounded: [], tern: [] };
  private rng: Rng;
  constructor(data: DatasetName) {
    this.pts = DATASETS[data](TERNARY.points, TERNARY.noise, makeRng(TERNARY.dataSeed));
    this.X = this.pts.map((p) => [p.x, p.y]);
    this.Y = this.pts.map((p) => p.label);
    this.full = new Net(TERNARY.sizes, { seed: TERNARY.seed });
    this.tern = new TernaryNet(TERNARY.sizes, TERNARY.seed);
    this.rounded = ternarise(this.full);
    this.rng = makeRng(TERNARY.seed + 100);
  }
  /** `epochs` epochs for both networks that learn, then one point on each accuracy curve. */
  train(epochs: number) {
    for (let e = 0; e < epochs; e++) {
      this.full.epoch(this.X, this.Y, this.rng, { lr: TERNARY.lr, batch: TERNARY.batch });
      const order = this.rng.shuffle(this.X.map((_, i) => i));
      for (let s = 0; s < order.length; s += TERNARY.batch) this.tern.step(this.X, this.Y, order.slice(s, s + TERNARY.batch), TERNARY.lr);
      this.epoch++;
    }
    this.rounded = ternarise(this.full);
    this.hist.full.push([this.epoch, accuracy(this.full, this.X, this.Y)]);
    this.hist.rounded.push([this.epoch, accuracy(this.rounded, this.X, this.Y)]);
    this.hist.tern.push([this.epoch, accuracy(this.tern.net, this.X, this.Y)]);
    for (const k of ["full", "rounded", "tern"] as const) if (this.hist[k].length > 400) this.hist[k].shift();
  }
}

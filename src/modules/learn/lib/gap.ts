import { DATASETS, type Point } from "@/modules/learn/lib/datasets2d";
import { Net } from "@/modules/learn/lib/nn";
import { makeRng, type Rng } from "@/modules/learn/lib/rng";

export type GapConfig = { noise: number; points: number };
export const GAP_DEFAULT: GapConfig = { noise: 0.45, points: 100 };
export const GAP_NETS = [
  { id: "small", label: "3 hidden units", hidden: 3 },
  { id: "large", label: "64 hidden units", hidden: 64 },
] as const;
const HELD = 300;

/**
 * Two networks, one small and one large, trained on the same noisy points and measured on the same held-out points.
 * Noise comes from blurring where the points sit, so the two classes overlap near the boundary.
 */
export class GapModel {
  nets: Net[];
  train: Point[];
  held: Point[];
  epoch = 0;
  /** Per network: loss on the training points and on the held-out points after each epoch (index 0 is before training). */
  hist: { train: number[]; held: number[] }[];
  private X: number[][];
  private Y: number[];
  private hX: number[][];
  private hY: number[];
  private rng: Rng;
  constructor(readonly cfg: GapConfig) {
    const rng = makeRng(17);
    const all = DATASETS.circle(cfg.points + HELD, cfg.noise * 1.6, rng);
    this.train = all.slice(0, cfg.points);
    this.held = all.slice(cfg.points);
    const enc = (p: Point) => [p.x, p.y];
    this.X = this.train.map(enc);
    this.Y = this.train.map((p) => p.label);
    this.hX = this.held.map(enc);
    this.hY = this.held.map((p) => p.label);
    this.nets = GAP_NETS.map((n) => new Net([2, n.hidden, 1], { seed: 5 }));
    this.rng = makeRng(23);
    this.hist = this.nets.map((n) => ({ train: [n.loss(this.X, this.Y)], held: [n.loss(this.hX, this.hY)] }));
  }

  /** Trains both networks for `n` more epochs (full passes in mini-batches of 10). */
  run(n: number) {
    for (let e = 0; e < n; e++) {
      this.nets.forEach((net, k) => {
        net.epoch(this.X, this.Y, this.rng, { lr: 0.05, optim: "sgd", batch: 10 });
        this.hist[k].train.push(net.loss(this.X, this.Y));
        this.hist[k].held.push(net.loss(this.hX, this.hY));
      });
      this.epoch++;
    }
  }

  /** Prediction of network `k` at a point of the plane. */
  predict(k: number, x: number, y: number): number {
    return this.nets[k].forward([x, y]);
  }
}

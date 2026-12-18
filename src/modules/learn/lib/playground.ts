import { DATASETS, FEATURES, FEATURE_SETS, type DatasetName, type Point } from "@/modules/learn/lib/datasets2d";
import { Net, type Act } from "@/modules/learn/lib/nn";
import { makeRng, type Rng } from "@/modules/learn/lib/rng";

export type ShapeId = "1x4" | "2x4" | "3deep" | "wide";
export const SHAPES: Record<ShapeId, { label: string; hidden: number[] }> = {
  "1x4": { label: "1×4", hidden: [4] },
  "2x4": { label: "2×4", hidden: [4, 4] },
  "3deep": { label: "3 deep", hidden: [6, 4, 3] },
  wide: { label: "Wide", hidden: [8, 8, 8] },
};
export type FeatureSet = keyof typeof FEATURE_SETS;

export type PlaygroundConfig = { data: DatasetName; noise: number; shape: ShapeId; act: Act; lr: number; feat: FeatureSet };

export const DEFAULT_CONFIG: PlaygroundConfig = { data: "circle", noise: 0.1, shape: "2x4", act: "tanh", lr: 0.06, feat: "plain" };

/** Grid resolution of the fields painted for the big picture and for each neuron's thumbnail. */
export const BIG_GRID = 56;
export const THUMB_GRID = 18;

/**
 * Everything the playground figure trains: half of the points are used to train, the other half are never trained on
 * (they only measure how well the network does on points it has not seen). The figure drives it through `tick`.
 */
export class PlaygroundModel {
  cfg: PlaygroundConfig;
  net!: Net;
  train: Point[] = [];
  held: Point[] = [];
  epoch = 0;
  trainLoss: number[] = [];
  heldLoss: number[] = [];
  prev: number[] = [];
  private X: number[][] = [];
  private Y: number[] = [];
  private tX: number[][] = [];
  private tY: number[] = [];
  private rng!: Rng;
  readonly nFeat: number;

  constructor(cfg: PlaygroundConfig) {
    this.cfg = cfg;
    this.nFeat = FEATURE_SETS[cfg.feat];
    this.rebuild();
  }

  /** Features of a point of the plane, in the order the network's inputs expect. */
  encode(p: { x: number; y: number }): number[] {
    return FEATURES.slice(0, this.nFeat).map((f) => f.f(p));
  }

  rebuild() {
    const rng = makeRng(4);
    const all = DATASETS[this.cfg.data](300, this.cfg.noise, rng);
    const order = rng.shuffle(all.map((_, i) => i));
    this.train = order.slice(0, 150).map((i) => all[i]);
    this.held = order.slice(150).map((i) => all[i]);
    this.X = this.train.map((p) => this.encode(p));
    this.Y = this.train.map((p) => p.label);
    this.tX = this.held.map((p) => this.encode(p));
    this.tY = this.held.map((p) => p.label);
    this.net = new Net([this.nFeat, ...SHAPES[this.cfg.shape].hidden, 1], { act: this.cfg.act, seed: 11 });
    this.rng = makeRng(21);
    this.epoch = 0;
    this.trainLoss = [this.net.loss(this.X, this.Y)];
    this.heldLoss = [this.net.loss(this.tX, this.tY)];
    this.prev = this.net.snapshot();
  }

  /** Changes the learning rate without restarting the run. */
  setLr(lr: number) {
    this.cfg = { ...this.cfg, lr };
  }

  /** Trains whole epochs until `until` (a `performance.now()` time) is reached; at least one epoch. Returns epochs run. */
  tick(until: number, maxEpochs = 40): number {
    let n = 0;
    do {
      this.prev = this.net.snapshot();
      this.net.epoch(this.X, this.Y, this.rng, { lr: this.cfg.lr, optim: "sgd", batch: 10 });
      this.epoch++;
      this.trainLoss.push(this.net.loss(this.X, this.Y));
      this.heldLoss.push(this.net.loss(this.tX, this.tY));
      n++;
    } while (n < maxEpochs && performance.now() < until);
    return n;
  }

  /** Output of the network over the square [-1, 1]^2, row 0 at the top, as an n x n grid of values in (-1, 1). */
  outputField(n = BIG_GRID): Float32Array {
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      const y = 1 - ((j + 0.5) / n) * 2;
      for (let i = 0; i < n; i++) out[j * n + i] = this.net.forward(this.encode({ x: -1 + ((i + 0.5) / n) * 2, y }));
    }
    return out;
  }

  /** For every layer of nodes (inputs, each hidden layer, the output) and each node, its value over a grid of the square. */
  nodeFields(n = THUMB_GRID): Float32Array[][] {
    const layers = this.net.sizes.length;
    const fields: Float32Array[][] = this.net.sizes.map((s) => Array.from({ length: s }, () => new Float32Array(n * n)));
    for (let j = 0; j < n; j++) {
      const y = 1 - ((j + 0.5) / n) * 2;
      for (let i = 0; i < n; i++) {
        const a = this.net.activations(this.encode({ x: -1 + ((i + 0.5) / n) * 2, y }));
        for (let l = 0; l < layers; l++) for (let k = 0; k < a[l].length; k++) fields[l][k][j * n + i] = a[l][k];
      }
    }
    return fields;
  }

  /** Change in each weight and bias during the last epoch (same order as `Net.snapshot`). */
  lastStep(): number[] {
    return this.net.snapshot().map((v, i) => v - this.prev[i]);
  }
}

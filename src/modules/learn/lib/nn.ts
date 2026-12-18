import { makeRng, type Rng } from "@/modules/learn/lib/rng";

export type Act = "tanh" | "relu" | "sigmoid";
export type Optim = "sgd" | "momentum" | "adam";

const ACTS: Record<Act, { f: (z: number) => number; d: (z: number, a: number) => number }> = {
  tanh: { f: Math.tanh, d: (_z, a) => 1 - a * a },
  relu: { f: (z) => (z > 0 ? z : 0), d: (z) => (z > 0 ? 1 : 0) },
  sigmoid: { f: (z) => 1 / (1 + Math.exp(-z)), d: (_z, a) => a * (1 - a) },
};

/** Everything one backward pass leaves behind for one example, layer by layer (layer 0 is the first weight layer). */
export type Trace = {
  /** `a[0]` is the input; `a[l + 1]` is the output of layer l. */
  a: number[][];
  /** Pre-activations of each layer. */
  z: number[][];
  /** dLoss/dz of each layer: what came back to the node, times its local slope. */
  delta: number[][];
  /** dLoss/dWeight of each layer, `out x in`, row-major. */
  gW: Float64Array[];
  gb: Float64Array[];
  out: number;
  loss: number;
};

/**
 * A fully connected network for the playground: hidden layers use the chosen activation, the single output is a tanh
 * (so labels are +1 / -1), and the loss is the squared error. Weights start from a seeded Xavier-style draw.
 */
export class Net {
  readonly sizes: number[];
  readonly act: Act;
  W: Float64Array[] = [];
  b: Float64Array[] = [];
  private vW: Float64Array[] = [];
  private vb: Float64Array[] = [];
  private sW: Float64Array[] = [];
  private sb: Float64Array[] = [];
  private t = 0;

  constructor(sizes: number[], opts: { act?: Act; seed?: number } = {}) {
    this.sizes = sizes;
    this.act = opts.act ?? "tanh";
    const rng = makeRng(opts.seed ?? 1);
    for (let l = 0; l < sizes.length - 1; l++) {
      const nin = sizes[l];
      const nout = sizes[l + 1];
      const sd = Math.sqrt(1 / nin);
      this.W.push(Float64Array.from({ length: nin * nout }, () => sd * rng.normal()));
      this.b.push(new Float64Array(nout));
    }
    this.resetState();
  }

  /** A network with the given weights (`W[l]` is `out x in`, row-major). */
  static fromWeights(sizes: number[], W: number[][], b: number[][], act: Act = "tanh"): Net {
    const n = new Net(sizes, { act });
    n.W = W.map((w) => Float64Array.from(w));
    n.b = b.map((v) => Float64Array.from(v));
    return n;
  }

  private resetState() {
    const zeros = (arrs: Float64Array[]) => arrs.map((a) => new Float64Array(a.length));
    this.vW = zeros(this.W);
    this.vb = zeros(this.b);
    this.sW = zeros(this.W);
    this.sb = zeros(this.b);
    this.t = 0;
  }

  get layers() {
    return this.sizes.length - 1;
  }

  paramCount(): number {
    return this.W.reduce((s, w) => s + w.length, 0) + this.b.reduce((s, v) => s + v.length, 0);
  }

  /** All layer outputs for one input: `a[0]` is the input itself. */
  activations(x: ArrayLike<number>): number[][] {
    return this.pass(x).a;
  }

  private pass(x: ArrayLike<number>) {
    const a: number[][] = [Array.from(x)];
    const z: number[][] = [];
    for (let l = 0; l < this.layers; l++) {
      const nin = this.sizes[l];
      const nout = this.sizes[l + 1];
      const zl = new Array<number>(nout);
      const al = new Array<number>(nout);
      const last = l === this.layers - 1;
      for (let j = 0; j < nout; j++) {
        let s = this.b[l][j];
        for (let i = 0; i < nin; i++) s += this.W[l][j * nin + i] * a[l][i];
        zl[j] = s;
        al[j] = last ? Math.tanh(s) : ACTS[this.act].f(s);
      }
      z.push(zl);
      a.push(al);
    }
    return { a, z };
  }

  forward(x: ArrayLike<number>): number {
    const { a } = this.pass(x);
    return a[a.length - 1][0];
  }

  /** Mean squared error over a set. */
  loss(X: ArrayLike<number>[], Y: ArrayLike<number>): number {
    if (!X.length) return 0;
    let s = 0;
    for (let k = 0; k < X.length; k++) {
      const d = this.forward(X[k]) - Y[k];
      s += d * d;
    }
    return s / X.length;
  }

  /** Forward and backward for one example, keeping every intermediate number. */
  trace(x: ArrayLike<number>, y: number): Trace {
    const { a, z } = this.pass(x);
    const L = this.layers;
    const out = a[L][0];
    const delta: number[][] = new Array(L);
    // Squared error: dLoss/dout = 2 (out - y); through the output tanh: times 1 - out^2.
    delta[L - 1] = [2 * (out - y) * (1 - out * out)];
    for (let l = L - 2; l >= 0; l--) {
      const nin = this.sizes[l + 1];
      const nout = this.sizes[l + 2];
      const d = new Array<number>(nin).fill(0);
      for (let i = 0; i < nin; i++) {
        let s = 0;
        for (let j = 0; j < nout; j++) s += this.W[l + 1][j * nin + i] * delta[l + 1][j];
        d[i] = s * ACTS[this.act].d(z[l][i], a[l + 1][i]);
      }
      delta[l] = d;
    }
    const gW: Float64Array[] = [];
    const gb: Float64Array[] = [];
    for (let l = 0; l < L; l++) {
      const nin = this.sizes[l];
      const nout = this.sizes[l + 1];
      const gw = new Float64Array(nin * nout);
      for (let j = 0; j < nout; j++) for (let i = 0; i < nin; i++) gw[j * nin + i] = delta[l][j] * a[l][i];
      gW.push(gw);
      gb.push(Float64Array.from(delta[l]));
    }
    return { a, z, delta, gW, gb, out, loss: (out - y) * (out - y) };
  }

  /**
   * One update on a mini-batch: average the per-example gradients, then step with plain SGD, momentum or Adam.
   * Returns the batch's mean loss before the step.
   */
  step(X: ArrayLike<number>[], Y: ArrayLike<number>, o: { lr: number; optim?: Optim; momentum?: number; indices?: number[] }): number {
    const idx = o.indices ?? X.map((_, i) => i);
    const L = this.layers;
    const gW = this.W.map((w) => new Float64Array(w.length));
    const gb = this.b.map((v) => new Float64Array(v.length));
    let loss = 0;
    for (const k of idx) {
      const t = this.trace(X[k], Y[k]);
      loss += t.loss;
      for (let l = 0; l < L; l++) {
        for (let i = 0; i < gW[l].length; i++) gW[l][i] += t.gW[l][i];
        for (let i = 0; i < gb[l].length; i++) gb[l][i] += t.gb[l][i];
      }
    }
    const inv = 1 / Math.max(1, idx.length);
    for (let l = 0; l < L; l++) {
      for (let i = 0; i < gW[l].length; i++) gW[l][i] *= inv;
      for (let i = 0; i < gb[l].length; i++) gb[l][i] *= inv;
    }
    this.apply(gW, gb, o.lr, o.optim ?? "sgd", o.momentum ?? 0.9);
    return loss * inv;
  }

  private apply(gW: Float64Array[], gb: Float64Array[], lr: number, optim: Optim, beta: number) {
    this.t += 1;
    const upd = (p: Float64Array, g: Float64Array, v: Float64Array, s: Float64Array) => {
      for (let i = 0; i < p.length; i++) {
        if (optim === "sgd") p[i] -= lr * g[i];
        else if (optim === "momentum") {
          v[i] = beta * v[i] + g[i];
          p[i] -= lr * v[i];
        } else {
          v[i] = 0.9 * v[i] + 0.1 * g[i];
          s[i] = 0.999 * s[i] + 0.001 * g[i] * g[i];
          const mh = v[i] / (1 - 0.9 ** this.t);
          const vh = s[i] / (1 - 0.999 ** this.t);
          p[i] -= (lr * mh) / (Math.sqrt(vh) + 1e-8);
        }
      }
    };
    for (let l = 0; l < this.layers; l++) {
      upd(this.W[l], gW[l], this.vW[l], this.sW[l]);
      upd(this.b[l], gb[l], this.vb[l], this.sb[l]);
    }
  }

  /** One pass over the data in shuffled mini-batches; returns the mean batch loss. */
  epoch(X: ArrayLike<number>[], Y: ArrayLike<number>, rng: Rng, o: { lr: number; optim?: Optim; momentum?: number; batch?: number }): number {
    const order = rng.shuffle(X.map((_, i) => i));
    const bs = o.batch ?? 10;
    let total = 0;
    let n = 0;
    for (let s = 0; s < order.length; s += bs) {
      const part = order.slice(s, s + bs);
      total += this.step(X, Y, { ...o, indices: part }) * part.length;
      n += part.length;
    }
    return n ? total / n : 0;
  }

  /** A flat copy of every weight and bias, for measuring how far a step moved them. */
  snapshot(): number[] {
    return [...this.W.flatMap((w) => Array.from(w)), ...this.b.flatMap((v) => Array.from(v))];
  }
}

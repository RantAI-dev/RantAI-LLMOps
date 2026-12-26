import { MICRO_VOCAB } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, type MicroParams } from "@/modules/learn/lib/micro";
import { pca2 } from "@/modules/learn/lib/pca";
import { makeRng } from "@/modules/learn/lib/rng";

/**
 * What the weights alone say about every feed-forward neuron of the micro transformer (lesson W1). Neuron f of layer l is three vectors:
 * a column of `wGate` and one of `wUp` (when it fires) and a row of `wDown` (what it writes). Nothing here runs the model.
 */
export type Neuron = {
  layer: number;
  index: number;
  /** The write direction u (a row of wDown, `dim` numbers). */
  u: Float64Array;
  /** ‖u‖. */
  norm: number;
  /** ‖gate‖·‖up‖. */
  gateUp: number;
  /** Excess kurtosis of u. */
  kurt: number;
  /** The weights-only lens peak: max |z| over the vocabulary of zscore(W_U (γ ⊙ u)). */
  peak: number;
  /** The strongest peak among sixteen random directions of the same length. */
  nullMax: number;
  up: { word: string; z: number }[];
  down: { word: string; z: number }[];
  pc: [number, number];
};
export type NeuronTable = { neurons: Neuron[]; frac: [number, number] };

const { dim: D, ffn: F, vocab: NV } = MICRO_CONFIG;
export const NULL_DIRECTIONS = 16;

/** zscore over the vocabulary of W_U (γ ⊙ u); the micro model ties its head to the embedding table. */
export function lensZ(params: MicroParams, u: ArrayLike<number>): Float64Array {
  const z = new Float64Array(NV);
  let mu = 0;
  for (let w = 0; w < NV; w++) {
    let s = 0;
    for (let d = 0; d < D; d++) s += params.emb[w * D + d] * params.finalNorm[d] * u[d];
    z[w] = s;
    mu += s / NV;
  }
  let sd = 0;
  for (let w = 0; w < NV; w++) sd += (z[w] - mu) ** 2;
  sd = Math.sqrt(sd / NV) || 1;
  for (let w = 0; w < NV; w++) z[w] = (z[w] - mu) / sd;
  return z;
}

export function neuronTable(params: MicroParams, seed = 2026): NeuronTable {
  const rng = makeRng(seed);
  const out: Neuron[] = [];
  for (let layer = 0; layer < MICRO_CONFIG.layers; layer++) {
    const P = params.layers[layer];
    for (let f = 0; f < F; f++) {
      const u = new Float64Array(D);
      let nu = 0;
      let g = 0;
      let up = 0;
      for (let d = 0; d < D; d++) {
        u[d] = P.wDown[f * D + d];
        nu += u[d] * u[d];
        g += P.wGate[d * F + f] ** 2;
        up += P.wUp[d * F + f] ** 2;
      }
      nu = Math.sqrt(nu);
      let mean = 0;
      for (let d = 0; d < D; d++) mean += u[d] / D;
      let m2 = 0;
      let m4 = 0;
      for (let d = 0; d < D; d++) {
        const e = u[d] - mean;
        m2 += (e * e) / D;
        m4 += e ** 4 / D;
      }
      const z = lensZ(params, u);
      const peak = z.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      let nullMax = 0;
      for (let k = 0; k < NULL_DIRECTIONS; k++) {
        const rv = Float64Array.from({ length: D }, () => rng.normal());
        const s = Math.sqrt(rv.reduce((a, x) => a + x * x, 0)) || 1;
        for (let d = 0; d < D; d++) rv[d] *= nu / s;
        for (const v of lensZ(params, rv)) nullMax = Math.max(nullMax, Math.abs(v));
      }
      const ord = Array.from(z, (v, i) => [i, v] as const).sort((a, b) => b[1] - a[1]);
      out.push({
        layer,
        index: f,
        u,
        norm: nu,
        gateUp: Math.sqrt(g * up),
        kurt: m4 / (m2 * m2 || 1e-12) - 3,
        peak,
        nullMax,
        up: ord.slice(0, 4).map(([i, v]) => ({ word: MICRO_VOCAB[i], z: v })),
        down: ord.slice(-3).reverse().map(([i, v]) => ({ word: MICRO_VOCAB[i], z: v })),
        pc: [0, 0],
      });
    }
  }
  const p = pca2(out.map((n) => n.u), 7);
  out.forEach((n, i) => (n.pc = p.proj[i]));
  return { neurons: out, frac: p.frac };
}

export const NEURON_STATS = [
  { id: "norm", label: "‖W_down column‖", get: (n: Neuron) => n.norm },
  { id: "gateup", label: "‖gate‖·‖up‖", get: (n: Neuron) => n.gateUp },
  { id: "kurt", label: "kurtosis", get: (n: Neuron) => n.kurt },
  { id: "lens", label: "lens peak |z|", get: (n: Neuron) => n.peak },
  { id: "layer", label: "layer", get: (n: Neuron) => n.layer },
] as const;
export type NeuronStatId = (typeof NEURON_STATS)[number]["id"];

/** Ranks scaled to [0, 1] (ties broken by order), for colouring. */
export function rankScale(vals: readonly number[]): number[] {
  const ord = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(vals.length);
  ord.forEach(([, i], k) => (out[i] = vals.length > 1 ? k / (vals.length - 1) : 0.5));
  return out;
}

/** Spearman's rank correlation. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  const ra = rankScale(a);
  const rb = rankScale(b);
  const n = a.length;
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mb = rb.reduce((s, v) => s + v, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = ra[i] - ma;
    const y = rb[i] - mb;
    sab += x * y;
    saa += x * x;
    sbb += y * y;
  }
  return sab / Math.sqrt(saa * sbb || 1);
}

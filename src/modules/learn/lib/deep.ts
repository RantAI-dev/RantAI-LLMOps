import { makeRng } from "@/modules/learn/lib/rng";

export type DeepCfg = {
  depth: number;
  act: "tanh" | "relu";
  init: "small" | "xavier" | "he";
  /** Multiplier on the initial weight scale. */
  gain: number;
  norm: "none" | "layer" | "rms";
  width?: number;
  batch?: number;
  seed?: number;
  /** Test hooks: replace the seeded input and the gradient sent back from the end. */
  x0?: Float64Array;
  g0?: Float64Array;
};

export type DeepRes = {
  /** Root-mean-square of the activations entering each layer (`[0]` is the input) and leaving the last one. */
  act: number[];
  /** Root-mean-square of the gradient with respect to the same activations, for one random gradient sent back from the end. */
  grad: number[];
  /** Fraction of the units of each layer's output that are saturated (tanh beyond 0.97 in size). Zero for ReLU. */
  sat: number[];
  /** The full gradient with respect to the input, and the last layer's output, for testing the backward pass. */
  gradIn: Float64Array;
  out: Float64Array;
};

const rms = (a: Float64Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};

/** The weight standard deviation for a layer of fan-in `n`, before the gain. */
export function initScale(init: DeepCfg["init"], n: number): number {
  return init === "small" ? 0.01 : init === "xavier" ? 1 / Math.sqrt(n) : Math.sqrt(2 / n);
}

/**
 * Pushes seeded unit-variance inputs through `depth` layers of x -> act(norm(x W)) and then one seeded gradient back.
 * The random matrices are the same for every setting (only rescaled by the init and gain), so whatever changes between
 * two settings is due to the scale or the normalisation, not to a different draw.
 */
export function deepRun(cfg: DeepCfg): DeepRes {
  const n = cfg.width ?? 64;
  const B = cfg.batch ?? 128;
  const L = cfg.depth;
  const rng = makeRng(cfg.seed ?? 3);
  const Wraw = Array.from({ length: L }, () => Float64Array.from({ length: n * n }, () => rng.normal()));
  const scale = initScale(cfg.init, n) * cfg.gain;
  let h = cfg.x0 ?? Float64Array.from({ length: B * n }, () => rng.normal());
  const g0 = cfg.g0 ?? Float64Array.from({ length: B * n }, () => rng.normal());

  const zs: Float64Array[] = [];
  const ns: Float64Array[] = [];
  const hs: Float64Array[] = [h];
  const aux: { r: Float64Array; mean: Float64Array }[] = [];
  const act: number[] = [rms(h)];
  const sat: number[] = [0];
  const eps = 1e-6;

  for (let l = 0; l < L; l++) {
    const W = Wraw[l];
    const z = new Float64Array(B * n);
    for (let b = 0; b < B; b++) {
      for (let j = 0; j < n; j++) {
        let s = 0;
        for (let i = 0; i < n; i++) s += h[b * n + i] * W[i * n + j];
        z[b * n + j] = s * scale;
      }
    }
    const nn = new Float64Array(B * n);
    const r = new Float64Array(B);
    const mean = new Float64Array(B);
    for (let b = 0; b < B; b++) {
      let m = 0;
      if (cfg.norm === "layer") {
        for (let j = 0; j < n; j++) m += z[b * n + j];
        m /= n;
      }
      let v = 0;
      for (let j = 0; j < n; j++) v += (z[b * n + j] - m) ** 2;
      const rr = cfg.norm === "none" ? 1 : Math.sqrt(v / n + eps);
      r[b] = rr;
      mean[b] = m;
      for (let j = 0; j < n; j++) nn[b * n + j] = cfg.norm === "none" ? z[b * n + j] : (z[b * n + j] - m) / rr;
    }
    const a = new Float64Array(B * n);
    let nsat = 0;
    for (let i = 0; i < a.length; i++) {
      a[i] = cfg.act === "tanh" ? Math.tanh(nn[i]) : nn[i] > 0 ? nn[i] : 0;
      if (cfg.act === "tanh" && Math.abs(a[i]) > 0.97) nsat++;
    }
    zs.push(z);
    ns.push(nn);
    aux.push({ r, mean });
    hs.push(a);
    act.push(rms(a));
    sat.push(nsat / a.length);
    h = a;
  }

  const grad = new Array<number>(L + 1);
  let g = g0;
  grad[L] = rms(g);
  for (let l = L - 1; l >= 0; l--) {
    const nn = ns[l];
    const a = hs[l + 1];
    const gn = new Float64Array(B * n);
    for (let i = 0; i < gn.length; i++) gn[i] = g[i] * (cfg.act === "tanh" ? 1 - a[i] * a[i] : nn[i] > 0 ? 1 : 0);
    const gz = new Float64Array(B * n);
    if (cfg.norm === "none") gz.set(gn);
    else {
      for (let b = 0; b < B; b++) {
        let mg = 0;
        let mgx = 0;
        for (let j = 0; j < n; j++) {
          mg += gn[b * n + j];
          mgx += gn[b * n + j] * nn[b * n + j];
        }
        mg /= n;
        mgx /= n;
        const rr = aux[l].r[b];
        for (let j = 0; j < n; j++) gz[b * n + j] = (gn[b * n + j] - (cfg.norm === "layer" ? mg : 0) - nn[b * n + j] * mgx) / rr;
      }
    }
    const W = Wraw[l];
    const gh = new Float64Array(B * n);
    for (let b = 0; b < B; b++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += gz[b * n + j] * W[i * n + j];
        gh[b * n + i] = s * scale;
      }
    }
    g = gh;
    grad[l] = rms(g);
  }
  return { act, grad, sat, gradIn: g, out: hs[L] };
}

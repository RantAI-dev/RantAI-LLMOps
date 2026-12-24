/**
 * The arithmetic of track S: what a training run costs (6ND, bytes per parameter, GPU-days), fused against unfused kernels,
 * a parallelism plan (memory and traffic per GPU, the pipeline bubble) and fitting a scaling law from IsoFLOP runs.
 * Plain functions on numbers: importable by Node's strip-types (the probe script does).
 */
import { makeRng } from "@/modules/learn/lib/rng";

// ---------------------------------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------------------------------

export const comma = (v: number): string => Math.round(v).toLocaleString("en-GB");

/** 7e9 -> "7B", 2e12 -> "2T", 128000 -> "128k". */
export function count(v: number): string {
  const a = Math.abs(v);
  const f = (x: number, s: string) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1).replace(/\.0$/, "") : x.toFixed(2).replace(/\.?0+$/, "")) + s;
  if (a >= 1e12) return f(v / 1e12, "T");
  if (a >= 1e9) return f(v / 1e9, "B");
  if (a >= 1e6) return f(v / 1e6, "M");
  if (a >= 1e3) return f(v / 1e3, "k");
  return f(v, "");
}

/** Decimal units, as vendors quote them: 80 GB is 80e9 bytes. */
export function bytesH(b: number): string {
  const a = Math.abs(b);
  if (a >= 1e15) return (b / 1e15).toFixed(1) + " PB";
  if (a >= 1e12) return (b / 1e12).toFixed(a >= 1e14 ? 0 : 1) + " TB";
  if (a >= 1e9) return (b / 1e9).toFixed(a >= 1e11 ? 0 : a >= 1e10 ? 1 : 2) + " GB";
  if (a >= 1e6) return (b / 1e6).toFixed(a >= 1e8 ? 0 : 1) + " MB";
  if (a >= 1e3) return (b / 1e3).toFixed(0) + " KB";
  return Math.round(b) + " B";
}

export function dur(s: number): string {
  if (!Number.isFinite(s)) return "–";
  if (s < 1e-3) return (s * 1e6).toFixed(0) + " µs";
  if (s < 1) return (s * 1e3).toFixed(s < 1e-2 ? 3 : 2) + " ms";
  if (s < 120) return s.toFixed(1) + " s";
  if (s < 7200) return (s / 60).toFixed(0) + " min";
  if (s < 3 * 86400) return (s / 3600).toFixed(1) + " hours";
  if (s < 2 * 3.156e7) return (s / 86400).toFixed(s < 30 * 86400 ? 1 : 0) + " days";
  return (s / 3.156e7).toFixed(1) + " years";
}

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Superscript digits for an integer or a one-decimal number ("-6" gives "⁻⁶"). */
export const sup = (v: number | string): string =>
  String(v)
    .replace(/-/g, "⁻")
    .replace(/\./g, "·")
    .replace(/\d/g, (d) => SUP[Number(d)]);

/** 1.2e24 -> "1.2 × 10²⁴". */
export function sci(v: number, d = 2): string {
  if (!Number.isFinite(v) || v === 0) return String(v);
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  return m.toFixed(d) + " × 10" + sup(e);
}

// ---------------------------------------------------------------------------------------------------------------------
// Hardware (vendors' published dense figures)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Dense (no sparsity) peak rates and memory as the vendors publish them; TF32 is what an "fp32" training run executes on these
 * chips' tensor cores. Checked from memory against the vendors' data sheets, not fetched in this stage (plan F2).
 */
export const GPUS = {
  A100: { name: "A100 80GB", bf16: 312e12, tf32: 156e12, mem: 80e9, bw: 2.039e12 },
  H100: { name: "H100 SXM", bf16: 989e12, tf32: 495e12, mem: 80e9, bw: 3.35e12 },
  // 192 GB of HBM3e per chip; NVIDIA's 8-GPU HGX B200 board quotes 180 GB usable per GPU (1.4 TB in all)
  B200: { name: "B200", bf16: 2250e12, tf32: 1100e12, mem: 192e9, bw: 8e12 },
} as const;
/** On-chip memory of the two chips the fusion figure offers: streaming multiprocessors, the most shared memory one SM can be given, L2. */
export const CHIPS = {
  A100: { sms: 108, smem: 164e3, l2: 40e6 },
  H100: { sms: 132, smem: 228e3, l2: 50e6 },
} as const;
export type GpuId = keyof typeof GPUS;
export type Gpu = (typeof GPUS)[GpuId];

// ---------------------------------------------------------------------------------------------------------------------
// S1: what one training run costs
// ---------------------------------------------------------------------------------------------------------------------

const REAL_SHAPES = [
  { N: 1.1e9, L: 22, d: 2048, name: "TinyLlama 1.1B" },
  { N: 7e9, L: 32, d: 4096, name: "Llama 2 7B" },
  { N: 13e9, L: 40, d: 5120, name: "Llama 2 13B" },
  { N: 70e9, L: 80, d: 8192, name: "Llama 2 70B" },
  { N: 405e9, L: 126, d: 16384, name: "Llama 3.1 405B" },
];

/** Layers and width of a dense transformer of N parameters: a published configuration near a published size, otherwise N = 12 L d^2 with width about 128 times depth. */
export function shapeOf(N: number): { L: number; d: number; name: string } {
  const real = REAL_SHAPES.find((x) => Math.abs(Math.log(N / x.N)) < 0.12);
  if (real) return { L: real.L, d: real.d, name: real.name };
  const L = Math.max(2, Math.round(Math.cbrt(N / (12 * 128 * 128))));
  const d = Math.max(128, Math.round(Math.sqrt(N / (12 * L)) / 128) * 128);
  return { L, d, name: "" };
}
export const SEQ = 4096;

export type Precision = "fp32" | "mixed";
export type Optimiser = "adamw" | "sgdm" | "sgd";
export type StatePart = { k: string; b: number; tone: "info" | "purple" | "success" | "warning" | "danger" | "ink" };

/** Bytes per parameter that the model state holds during training. */
export function stateBytes(prec: Precision, opt: Optimiser): StatePart[] {
  const w = prec === "fp32" ? 4 : 2;
  const parts: StatePart[] = [
    { k: "weights", b: w, tone: "info" },
    { k: "gradients", b: w, tone: "purple" },
  ];
  if (prec !== "fp32") parts.push({ k: "fp32 master copy", b: 4, tone: "success" });
  if (opt !== "sgd") parts.push({ k: opt === "adamw" ? "Adam m (fp32)" : "momentum (fp32)", b: 4, tone: "warning" });
  if (opt === "adamw") parts.push({ k: "Adam v (fp32)", b: 4, tone: "ink" });
  return parts;
}

export type CostInput = { N: number; D: number; prec: Precision; opt: Optimiser; gpu: GpuId; mfu: number; gpus: number; ckpt: boolean };

export function trainingCost(i: CostInput) {
  const g = GPUS[i.gpu];
  const { L, d, name } = shapeOf(i.N);
  const flops = 6 * i.N * i.D;
  const attnShare = (6 * L * SEQ * d) / (6 * i.N);
  const peak = i.prec === "fp32" ? g.tf32 : g.bf16;
  const gpuSeconds = flops / (peak * i.mfu);
  const parts = stateBytes(i.prec, i.opt);
  const bytesPerParam = parts.reduce((p, q) => p + q.b, 0);
  const actB = i.prec === "fp32" ? 2 : 1;
  const activations = i.ckpt ? (2 * SEQ * d * L + 34 * SEQ * d) * actB : 34 * SEQ * d * L * actB;
  const stateTotal = bytesPerParam * i.N;
  const total = stateTotal + activations;
  return {
    flops,
    peak,
    gpuSeconds,
    gpuDays: gpuSeconds / 86400,
    wallSeconds: gpuSeconds / i.gpus,
    tokensPerGpuPerSecond: (peak * i.mfu) / (6 * i.N),
    attnShare,
    layers: L,
    width: d,
    shapeName: name,
    parts,
    bytesPerParam,
    stateTotal,
    activations,
    total,
    gpusNeeded: Math.ceil(total / (g.mem * 0.9)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// S2: fused against unfused kernels
// ---------------------------------------------------------------------------------------------------------------------

/** FLOPs per element, and the extra bytes (in units of one bf16 element) of a second tensor the operation reads. */
export const CHAIN = [
  { k: "× scale", f: 1, extra: 0 },
  { k: "+ bias", f: 1, extra: 0 },
  { k: "GELU", f: 8, extra: 0 },
  { k: "× dropout mask", f: 1, extra: 0.5 },
  { k: "+ residual", f: 1, extra: 1 },
  { k: "× gate", f: 1, extra: 1 },
  { k: "tanh", f: 6, extra: 0 },
  { k: "clip", f: 2, extra: 0 },
] as const;
export const LAUNCH_SECONDS = 4e-6;

export type Kernel = { name: string; bytes: number; flops: number; time: number; start: number; ai: number };

/** A chain of elementwise operations on n bf16 elements, as separate kernels and as one fused kernel (roofline time plus about 4 microseconds per launch). */
export function fusion(nOps: number, n: number, g: Pick<Gpu, "bf16" | "bw">) {
  const ops = CHAIN.slice(0, nOps);
  const kernelTime = (f: number, b: number) => Math.max(f / g.bf16, b / g.bw) + LAUNCH_SECONDS;
  let clock = 0;
  let unfusedBytes = 0;
  const kernels: Kernel[] = ops.map((o) => {
    const bytes = n * 2 * (2 + o.extra);
    const flops = n * o.f;
    const time = kernelTime(flops, bytes);
    const k = { name: o.k, bytes, flops, time, start: clock, ai: flops / bytes };
    clock += time;
    unfusedBytes += bytes;
    return k;
  });
  const fusedBytes = n * 2 * (2 + ops.reduce((p, o) => p + o.extra, 0));
  const fusedFlops = n * ops.reduce((p, o) => p + o.f, 0);
  return { kernels, unfusedTime: clock, unfusedBytes, fusedBytes, fusedFlops, fusedTime: kernelTime(fusedFlops, fusedBytes), fusedIntensity: fusedFlops / fusedBytes };
}

// ---------------------------------------------------------------------------------------------------------------------
// S4: a parallelism plan
// ---------------------------------------------------------------------------------------------------------------------

export type Schedule = "gpipe" | "1f1b";
export type PipeOp = { stage: number; k: "F" | "B"; j: number; start: number; end: number };

/**
 * Simulate a pipeline schedule with p stages and m micro-batches: a forward pass takes 1 unit, a backward pass 2, and each waits
 * for its neighbour. `bubble` is the idle share of the p stages' time; it comes out as (p - 1) / (m + p - 1) for both schedules.
 */
export function pipeline(p: number, m: number, kind: Schedule): { ops: PipeOp[]; T: number; bubble: number } {
  const orders: ["F" | "B", number][][] = [];
  for (let i = 0; i < p; i++) {
    const ops: ["F" | "B", number][] = [];
    if (kind === "gpipe") {
      for (let j = 0; j < m; j++) ops.push(["F", j]);
      for (let j = 0; j < m; j++) ops.push(["B", j]);
    } else {
      const warm = Math.min(p - 1 - i, m);
      for (let j = 0; j < warm; j++) ops.push(["F", j]);
      for (let j = 0; j < m - warm; j++) {
        ops.push(["F", warm + j]);
        ops.push(["B", j]);
      }
      for (let j = m - warm; j < m; j++) ops.push(["B", j]);
    }
    orders.push(ops);
  }
  const done = new Map<string, number>();
  const free = new Array<number>(p).fill(0);
  const ptr = new Array<number>(p).fill(0);
  const out: PipeOp[] = [];
  let left = p * 2 * m;
  let guard = 0;
  while (left > 0 && guard++ < 100000) {
    for (let i = 0; i < p; i++) {
      if (ptr[i] >= orders[i].length) continue;
      const [k, j] = orders[i][ptr[i]];
      const dep = k === "F" ? (i > 0 ? "F" + (i - 1) + "," + j : null) : i < p - 1 ? "B" + (i + 1) + "," + j : "F" + i + "," + j;
      if (dep && !done.has(dep)) continue;
      const start = Math.max(free[i], dep ? (done.get(dep) as number) : 0);
      const end = start + (k === "F" ? 1 : 2);
      done.set(k + i + "," + j, end);
      free[i] = end;
      ptr[i]++;
      left--;
      out.push({ stage: i, k, j, start, end });
    }
  }
  const T = Math.max(...free);
  return { ops: out, T, bubble: 1 - (3 * m) / T };
}

/** The textbook bubble fraction. */
export const bubbleFormula = (p: number, m: number): number => (p - 1) / (m + p - 1);

export type PlanInput = { N: number; dp: number; tp: number; pp: number; m: number; zero: 0 | 1 | 2 | 3; sched: Schedule };

/** Memory held by one GPU and bytes it sends per step (mixed-precision AdamW, 16 bytes per parameter; activations after Korthikanti et al., 2022, with FlashAttention). */
export function parallelPlan(i: PlanInput) {
  const { N, dp, tp, pp, m, zero: z } = i;
  const { L, d } = shapeOf(N);
  const shard = N / (tp * pp);
  const weights = (2 * shard) / (z >= 3 ? dp : 1);
  const gradients = (2 * shard) / (z >= 2 ? dp : 1);
  const optimiser = (12 * shard) / (z >= 1 ? dp : 1);
  const inflight = pp === 1 ? 1 : i.sched === "gpipe" ? m : Math.min(m, pp);
  const activations = SEQ * d * (10 + 24 / tp) * Math.ceil(L / pp) * inflight;
  const total = weights + gradients + optimiser + activations;
  const ring = (k: number) => (k > 1 ? (2 * (k - 1)) / k : 0);
  const dpBytes = (z >= 3 ? 1.5 : 1) * ring(dp) * 2 * shard;
  const tpBytes = tp > 1 ? m * Math.ceil(L / pp) * 4 * ring(tp) * SEQ * d * 2 : 0;
  const ppBytes = pp > 1 ? m * 2 * SEQ * d * 2 : 0;
  return { layers: L, width: d, shard, weights, gradients, optimiser, inflight, activations, total, dpBytes, tpBytes, ppBytes, gpus: dp * tp * pp, tokensPerStep: dp * m * SEQ };
}

// ---------------------------------------------------------------------------------------------------------------------
// S6: fitting a scaling law
// ---------------------------------------------------------------------------------------------------------------------

export type Law = { E: number; A: number; B: number; a: number; b: number };
/** The Chinchilla fit (Hoffmann et al., 2022, approach 3): the "true" law of the figure. */
export const TRUE_LAW: Law = { E: 1.69, A: 406.4, B: 410.7, a: 0.34, b: 0.28 };

export const lawLoss = (p: Law, N: number, D: number): number => p.E + p.A / N ** p.a + p.B / D ** p.b;

/** The compute-optimal split of C = 6ND under L = E + A/N^a + B/D^b: N* = G (C/6)^(b/(a+b)) with G = (aA / bB)^(1/(a+b)). */
export function optimum(p: Law, C: number): { N: number; D: number; L: number } {
  const G = ((p.a * p.A) / (p.b * p.B)) ** (1 / (p.a + p.b));
  const N = G * (C / 6) ** (p.b / (p.a + p.b));
  const D = C / (6 * N);
  return { N, D, L: lawLoss(p, N, D) };
}

export const BUDGETS = [1e17, 3e17, 1e18, 3e18, 1e19] as const;
export const SIZES: number[] = Array.from({ length: 7 }, (_, i) => 10 ** (7 + i / 3));

export type FitRun = { bi: number; si: number; C: number; N: number; D: number; loss: number; z: number };

/** 35 runs, five budgets by seven sizes, with multiplicative Gaussian noise; `z` is each run's unit noise, so the amount can change without redrawing. */
export function makeRuns(seed: number, noise: number): FitRun[] {
  const rng = makeRng(6000 + seed);
  const runs: FitRun[] = [];
  BUDGETS.forEach((C, bi) =>
    SIZES.forEach((N, si) => {
      const D = C / (6 * N);
      const z = rng.normal();
      runs.push({ bi, si, C, N, D, loss: lawLoss(TRUE_LAW, N, D) * (1 + noise * z), z });
    }),
  );
  return runs;
}

function det3(m: number[][]): number {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

/**
 * Least-squares fit of E, A, B, a, b to the runs: for each (a, b) on a grid the problem is linear in (E, A, B), so solve that
 * exactly (non-negative coefficients only) and keep the best; then refine the grid around the winner. Null with fewer than five runs.
 */
export function fitLaw(runs: readonly Pick<FitRun, "N" | "D" | "loss">[]): (Law & { sse: number }) | null {
  if (runs.length < 5) return null;
  const tryAB = (a: number, b: number): (Law & { sse: number }) | null => {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const v = [0, 0, 0];
    const feats = runs.map((r) => [1, r.N ** -a, r.D ** -b]);
    // columns scaled to unit size, so the normal equations stay well conditioned
    const sc = [0, 1, 2].map((k) => Math.max(...feats.map((f) => f[k])) || 1);
    feats.forEach((f, i) => {
      const g = f.map((x, k) => x / sc[k]);
      for (let p = 0; p < 3; p++) {
        v[p] += g[p] * runs[i].loss;
        for (let q = 0; q < 3; q++) M[p][q] += g[p] * g[q];
      }
    });
    const d0 = det3(M);
    if (Math.abs(d0) < 1e-30) return null;
    const sol = [0, 1, 2].map((k) => det3(M.map((row, i) => row.map((x, j) => (j === k ? v[i] : x)))) / d0);
    const [E, A, B] = sol.map((x, k) => x / sc[k]);
    if (E < 0 || A < 0 || B < 0) return null;
    let sse = 0;
    runs.forEach((r, i) => {
      const e = E + A * feats[i][1] + B * feats[i][2] - r.loss;
      sse += e * e;
    });
    return { E, A, B, a, b, sse };
  };
  let best: (Law & { sse: number }) | null = null;
  for (let a = 0.1; a <= 0.7001; a += 0.02) {
    for (let b = 0.1; b <= 0.7001; b += 0.02) {
      const f = tryAB(a, b);
      if (f && (!best || f.sse < best.sse)) best = f;
    }
  }
  if (!best) return null;
  const a0 = best.a;
  const b0 = best.b;
  for (let a = a0 - 0.02; a <= a0 + 0.02001; a += 0.002) {
    for (let b = b0 - 0.02; b <= b0 + 0.02001; b += 0.002) {
      if (a <= 0.02 || b <= 0.02) continue;
      const f = tryAB(a, b);
      if (f && f.sse < best.sse) best = f;
    }
  }
  return best;
}

/** Which of the 35 runs each button selects. */
export const PRESETS: Record<"all" | "small" | "big", (bi: number, si: number) => boolean> = {
  all: () => true,
  small: (bi) => bi <= 1,
  big: (bi) => bi >= 3,
};

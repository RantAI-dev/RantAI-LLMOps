import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Block quantisation, the scheme of lesson E1: the weights are cut into blocks, every block keeps a minimum and a step size,
 * and every weight is stored as a small whole number of steps above the minimum. Round-to-nearest, so a weight is off by at
 * most half a step. The two block numbers are counted as 16-bit each when the bits per weight are worked out.
 * (Simplified on purpose: real formats such as Q4_K nest a second level of scales inside a super-block.)
 */
export type QuantBlock = { at: number; lo: number; step: number; ints: number[] };
export type QuantResult = {
  out: Float32Array;
  blocks: QuantBlock[];
  bits: number;
  blockSize: number;
  /** Root-mean-square rounding error. */
  rmse: number;
  /** The error's size relative to the weights' own: sqrt(sum err^2 / sum w^2). */
  relative: number;
  /** Bits per weight including the two 16-bit numbers every block keeps. */
  bpw: number;
};

/** Bits per weight of `bits`-bit integers in blocks of `blockSize` with a 16-bit minimum and a 16-bit step each. */
export const bitsPerWeight = (bits: number, blockSize: number): number => bits + 32 / blockSize;

export function quantBlock(row: ArrayLike<number>, bits: number, blockSize: number): QuantResult {
  const levels = 2 ** bits - 1;
  const out = new Float32Array(row.length);
  const blocks: QuantBlock[] = [];
  for (let b = 0; b < row.length; b += blockSize) {
    const e = Math.min(row.length, b + blockSize);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = b; i < e; i++) {
      if (row[i] < lo) lo = row[i];
      if (row[i] > hi) hi = row[i];
    }
    const step = (hi - lo) / levels || 1e-9;
    const ints: number[] = [];
    for (let i = b; i < e; i++) {
      const q = Math.max(0, Math.min(levels, Math.round((row[i] - lo) / step)));
      ints.push(q);
      out[i] = lo + q * step;
    }
    blocks.push({ at: b, lo, step, ints });
  }
  let se = 0;
  let sx = 0;
  for (let i = 0; i < row.length; i++) {
    const d = row[i] - out[i];
    se += d * d;
    sx += row[i] * row[i];
  }
  return { out, blocks, bits, blockSize, rmse: Math.sqrt(se / row.length), relative: Math.sqrt(se / (sx || 1e-12)), bpw: bitsPerWeight(bits, blockSize) };
}

export const QUANT_WIDTHS = [2, 3, 4, 5, 6, 8] as const;

/** What the same weights cost and lose at every width, at one block size. */
export const quantSweep = (row: ArrayLike<number>, blockSize: number) => QUANT_WIDTHS.map((bits) => quantBlock(row, bits, blockSize));

/** Size of a model in GB (10^9 bytes) from its parameter count and bits per weight. */
export const modelGB = (params: number, bpw: number): number => (params * bpw) / 8 / 1e9;

/* ------------------------------------------------------------------------------------------------------------------ *
 * Lesson W4: an edit written back into a quantised block of 256 weights. Three formats in the manner of Q8_0, Q6_K and Q4_K,
 * SIMPLIFIED on purpose: the scales are plain min/max fits (no iterative search for the best scale), so the numbers are this
 * course's own and are not the ones a real file would give. What is kept from the real formats is the structure: Q8_0 has eight
 * blocks of 32 with one scale each; Q6_K sixteen of 16 with an 8-bit scale under one super-scale; Q4_K eight of 32 with a 6-bit
 * scale and a 6-bit minimum under two super-numbers. Scales are stored as 16-bit floats, codes are whole numbers.
 * ------------------------------------------------------------------------------------------------------------------ */

export type GridFormat = "Q8_0" | "Q6_K" | "Q4_K";
export const GRID_FORMATS: readonly GridFormat[] = ["Q8_0", "Q6_K", "Q4_K"];
export const GRID_INFO: Record<GridFormat, { bytes: number; bpw: number; what: string }> = {
  Q8_0: { bytes: 272, bpw: 8.5, what: "8 blocks of 32 · f16 scale · int8 codes" },
  Q6_K: { bytes: 210, bpw: 6.5625, what: "16 × 16 · 8-bit scales · 6-bit codes" },
  Q4_K: { bytes: 144, bpw: 4.5, what: "8 × 32 · 6-bit scales and minimums · 4-bit codes" },
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Round half to even, as `round_ties_even` does. */
export const roundEven = (x: number): number => {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
};
/** The nearest half-precision value (a block's scales are stored as 16-bit floats). */
export function toHalf(x: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const e = Math.max(Math.floor(Math.log2(Math.abs(x))), -14);
  const q = 2 ** (e - 10);
  return Math.round(x / q) * q;
}

/** A block as stored: what it dequantises to (`out`) and the numbers `rewrite` needs to re-round on the same scales. */
export type GridBlock = { out: Float32Array; d: number; dmin: number; s: number[]; m: number[] };

export function encodeGrid(fmt: GridFormat, x: ArrayLike<number>): GridBlock {
  const out = new Float32Array(256);
  if (fmt === "Q8_0") {
    const s: number[] = [];
    for (let j = 0; j < 8; j++) {
      let am = 0;
      for (let i = 0; i < 32; i++) am = Math.max(am, Math.abs(x[j * 32 + i]));
      const d = toHalf(am / 127);
      s.push(d);
      for (let i = 0; i < 32; i++) out[j * 32 + i] = d ? d * clamp(Math.round(x[j * 32 + i] / d), -128, 127) : 0;
    }
    return { out, d: 0, dmin: 0, s, m: [] };
  }
  if (fmt === "Q6_K") {
    const sc: number[] = [];
    for (let j = 0; j < 16; j++) {
      let am = 0;
      for (let i = 0; i < 16; i++) am = Math.max(am, Math.abs(x[j * 16 + i]));
      sc.push(am / 32);
    }
    const d = toHalf(Math.max(...sc) / 127);
    const s = sc.map((v) => (d ? clamp(Math.round(v / d), 0, 127) : 0));
    for (let j = 0; j < 16; j++) {
      const st = d * s[j];
      for (let i = 0; i < 16; i++) out[j * 16 + i] = st ? st * clamp(Math.round(x[j * 16 + i] / st), -32, 31) : 0;
    }
    return { out, d, dmin: 0, s, m: [] };
  }
  const sc: number[] = [];
  const mi: number[] = [];
  for (let j = 0; j < 8; j++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 32; i++) {
      lo = Math.min(lo, x[j * 32 + i]);
      hi = Math.max(hi, x[j * 32 + i]);
    }
    lo = Math.min(lo, 0);
    sc.push((hi - lo) / 15);
    mi.push(-lo);
  }
  const d = toHalf(Math.max(...sc) / 63);
  const dmin = toHalf(Math.max(...mi) / 63);
  const s = sc.map((v) => (d ? clamp(Math.round(v / d), 0, 63) : 0));
  const m = mi.map((v) => (dmin ? clamp(Math.round(v / dmin), 0, 63) : 0));
  for (let j = 0; j < 8; j++) {
    const d1 = d * s[j];
    const m1 = dmin * m[j];
    for (let i = 0; i < 32; i++) {
      const k = j * 32 + i;
      out[k] = d1 ? d1 * clamp(Math.round((x[k] + m1) / d1), 0, 15) - m1 : -m1;
    }
  }
  return { out, d, dmin, s, m };
}

/** Writes an edit back keeping the block's scales: only the weights that differ from `orig` are re-rounded, on the old steps. */
export function rewriteOnGrid(fmt: GridFormat, b: GridBlock, orig: ArrayLike<number>, cur: ArrayLike<number>): Float32Array | null {
  const out = Float32Array.from(b.out);
  for (let k = 0; k < 256; k++) {
    if (cur[k] === orig[k]) continue;
    if (fmt === "Q8_0") {
      const d = b.s[k >> 5];
      if (!d) return null;
      out[k] = d * clamp(roundEven(cur[k] / d), -128, 127);
    } else if (fmt === "Q6_K") {
      const st = b.d * b.s[k >> 4];
      if (!st) return null;
      out[k] = st * clamp(roundEven(cur[k] / st), -32, 31);
    } else {
      const j = k >> 5;
      const d1 = b.d * b.s[j];
      const m1 = b.dmin * b.m[j];
      out[k] = (d1 ? d1 * clamp(roundEven((cur[k] + m1) / d1), 0, 15) : 0) - m1;
    }
  }
  return out;
}

/** One block of 256 weights shaped like a real `ffn_down` row: sigma 0.02, a few heavy tails, and one outlier of `outlier` sigma, which sets the scale. */
export function realBlock(seed: number, outlier: number): Float32Array {
  const r = makeRng(seed);
  const x = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    let g = r.normal();
    if (r.next() < 0.02) g *= 3;
    x[i] = Math.fround(g * 0.02);
  }
  x[Math.floor(r.next() * 256)] = Math.fround(outlier * 0.02 * (r.next() < 0.5 ? -1 : 1));
  return x;
}

export type GridEdit = {
  orig: Float32Array;
  cur: Float32Array;
  back: Float32Array;
  idx: number[];
  /** The block kept its own grid (true) or was re-encoded whole (false). */
  kept: boolean;
  moved: number;
  /** Share of the asked-for movement that did not land (on the weights addressed), 0..1. */
  miss: number;
  /** Movement that landed on weights nobody asked about, relative to the asked-for movement. */
  coll: number;
  /** Sums of squares behind those two ratios: asked for, missed, collateral. */
  want: number;
  missSq: number;
  collSq: number;
};

/** Multiplies `k` of an already-quantised block's weights by (1 + delta) and writes the block back by whichever route lands closer to the asked-for values. */
export function editBlock(fmt: GridFormat, x: ArrayLike<number>, k: number, delta: number, seed: number): GridEdit {
  const base = encodeGrid(fmt, x);
  const orig = base.out;
  const cur = Float32Array.from(orig);
  const r = makeRng(seed);
  const idx: number[] = [];
  while (idx.length < k) {
    const i = r.int(256);
    if (!idx.includes(i) && orig[i] !== 0) idx.push(i);
  }
  for (const i of idx) cur[i] = Math.fround(orig[i] * (1 + delta));
  const full = encodeGrid(fmt, cur).out;
  const keep = rewriteOnGrid(fmt, base, orig, cur);
  const err = (a: ArrayLike<number>) => {
    let e = 0;
    for (let i = 0; i < 256; i++) e += (a[i] - cur[i]) ** 2;
    return e;
  };
  const kept = !!keep && err(keep) <= err(full);
  const back = kept ? keep! : full;
  let want = 0;
  let missSq = 0;
  let collSq = 0;
  let moved = 0;
  for (let i = 0; i < 256; i++) {
    want += (cur[i] - orig[i]) ** 2;
    const g = (back[i] - cur[i]) ** 2;
    if (cur[i] === orig[i]) collSq += g;
    else missSq += g;
    if (back[i] !== orig[i]) moved++;
  }
  return { orig, cur, back, idx, kept, moved, miss: want > 0 ? Math.min(1, Math.sqrt(missSq / want)) : 0, coll: want > 0 ? Math.sqrt(collSq / want) : 0, want, missSq, collSq };
}

export const GRID_DELTAS = [0.02, 0.04, 0.06, 0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5] as const;
/** Share of the edit lost against its size, over 48 blocks with the sign of the edit alternating: sqrt(sum miss / sum asked) and the same for collateral. */
export function gridCurve(k: number, outlier: number): Record<GridFormat, { d: number; miss: number; coll: number }[]> {
  const out = {} as Record<GridFormat, { d: number; miss: number; coll: number }[]>;
  for (const f of GRID_FORMATS)
    out[f] = GRID_DELTAS.map((dl) => {
      let want = 0;
      let miss = 0;
      let coll = 0;
      for (let b = 0; b < 48; b++) {
        const e = editBlock(f, realBlock(700 + b, outlier), k, b % 2 ? dl : -dl, 900 + b);
        want += e.want;
        miss += e.missSq;
        coll += e.collSq;
      }
      return { d: dl, miss: Math.min(1, Math.sqrt(miss / want)), coll: Math.sqrt(coll / want) };
    });
  return out;
}

/** The ±delta edit of `k` weights over `blocks` blocks (the sign alternating): the share lost, the collateral, and in how many blocks anything moved / the grid was kept. */
export function gridSurvival(fmt: GridFormat, k: number, outlier: number, delta: number, blocks = 48): { miss: number; coll: number; movedBlocks: number; keptBlocks: number; blocks: number } {
  let want = 0;
  let miss = 0;
  let coll = 0;
  let movedBlocks = 0;
  let keptBlocks = 0;
  for (let b = 0; b < blocks; b++) {
    const e = editBlock(fmt, realBlock(700 + b, outlier), k, b % 2 ? delta : -delta, 900 + b);
    want += e.want;
    miss += e.missSq;
    coll += e.collSq;
    if (e.moved > 0) movedBlocks++;
    if (e.kept) keptBlocks++;
  }
  return { miss: Math.min(1, Math.sqrt(miss / want)), coll: Math.sqrt(coll / want), movedBlocks, keptBlocks, blocks };
}

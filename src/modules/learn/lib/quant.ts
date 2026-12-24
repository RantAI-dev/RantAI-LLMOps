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

/**
 * Binary floating-point formats, encoded for real: round to nearest, ties to even, with subnormals and overflow. Used by the
 * number-formats figure of lesson S3 (fp32, fp16, bf16 and the two fp8 formats) and by the exercises that read a limit off a format.
 */
import { makeRng } from "@/modules/learn/lib/rng";
import { sup } from "@/modules/learn/lib/systems";

export type FloatFormat = { name: string; E: number; M: number; bias: number; ieee: boolean };

export const FORMATS = {
  fp32: { name: "fp32", E: 8, M: 23, bias: 127, ieee: true },
  fp16: { name: "fp16", E: 5, M: 10, bias: 15, ieee: true },
  bf16: { name: "bf16", E: 8, M: 7, bias: 127, ieee: true },
  e4m3: { name: "fp8 e4m3", E: 4, M: 3, bias: 7, ieee: false },
  e5m2: { name: "fp8 e5m2", E: 5, M: 2, bias: 15, ieee: true },
} as const satisfies Record<string, FloatFormat>;

export type FormatId = keyof typeof FORMATS;
export const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];

export type Limits = { topField: number; topMant: number; max: number; minNormal: number; minSub: number; eps: number };

/**
 * The limits of a format from its field widths. e4m3 (the "FN" variant) has no infinity: its top exponent holds ordinary numbers and
 * only S.1111.111 is NaN. `eps` is 2^-M, the spacing between 1 and the next number.
 */
export function limits(f: FloatFormat): Limits {
  const topField = f.ieee ? 2 ** f.E - 2 : 2 ** f.E - 1;
  const topMant = f.ieee ? 2 ** f.M - 1 : 2 ** f.M - 2;
  return {
    topField,
    topMant,
    max: (1 + topMant / 2 ** f.M) * 2 ** (topField - f.bias),
    minNormal: 2 ** (1 - f.bias),
    minSub: 2 ** (1 - f.bias - f.M),
    eps: 2 ** -f.M,
  };
}

/** Round to the nearest integer, ties to the even one. */
export const roundHalfEven = (r: number): number => {
  const fl = Math.floor(r);
  const d = r - fl;
  return d > 0.5 || (d === 0.5 && fl % 2 === 1) ? fl + 1 : fl;
};

/** The value stored at position `idx` of the format's ordered list of non-negative numbers (field * 2^M + mantissa). */
export function valueAt(f: FloatFormat, idx: number): number {
  const P = 2 ** f.M;
  const field = Math.floor(idx / P);
  const mant = idx - field * P;
  return field === 0 ? mant * 2 ** (1 - f.bias - f.M) : (1 + mant / P) * 2 ** (field - f.bias);
}

export type Encoded = { field: number; mant: number; value: number; kind: "zero" | "subnormal" | "normal" | "overflow"; idx: number; lim: Limits };

/** Round a number into the format the way hardware does. Overflow gives infinity (NaN for e4m3, which has none). Negative and zero inputs give zero. */
export function encode(x: number, f: FloatFormat): Encoded {
  const lim = limits(f);
  const P = 2 ** f.M;
  if (!(x > 0)) return { field: 0, mant: 0, value: 0, kind: "zero", idx: 0, lim };
  let field: number;
  let mant: number;
  if (x < lim.minNormal) {
    const q = roundHalfEven(x / lim.minSub);
    if (q >= P) {
      field = 1;
      mant = 0;
    } else {
      field = 0;
      mant = q;
    }
  } else {
    let e = Math.floor(Math.log2(x));
    while (2 ** e > x) e--;
    while (2 ** (e + 1) <= x) e++;
    let q = roundHalfEven(x / 2 ** (e - f.M));
    if (q >= 2 * P) {
      e++;
      q = P;
    }
    field = e + f.bias;
    mant = q - P;
  }
  if (field > lim.topField || (field === lim.topField && mant > lim.topMant)) {
    return {
      field: f.ieee ? lim.topField + 1 : lim.topField,
      mant: f.ieee ? 0 : P - 1,
      value: f.ieee ? Infinity : Number.NaN,
      kind: "overflow",
      idx: lim.topField * P + lim.topMant,
      lim,
    };
  }
  const idx = field * P + mant;
  const value = valueAt(f, idx);
  return { field, mant, value, kind: value === 0 ? "zero" : field === 0 ? "subnormal" : "normal", idx, lim };
}

/** Largest finite value of a format: fp16 gives 65504, e4m3 gives 448. */
export const maxFinite = (f: FloatFormat): number => limits(f).max;

/**
 * 4,000 gradient magnitudes for the loss-scaling demonstration: log10 |g| is normal with mean -6.5 and standard deviation 1.1, the
 * kind of long low tail activation gradients have in fp16 training (Micikevicius et al., 2018). Seeded, so identical every visit.
 */
export const GRADIENTS: Float64Array = (() => {
  const rng = makeRng(20180215);
  const out = new Float64Array(4000);
  for (let i = 0; i < out.length; i++) out[i] = -6.5 + 1.1 * rng.normal();
  return out;
})();

export type GradientShare = { zeroOrOverflow: number; subnormal: number; normal: number };

/** Where the gradients land in a format once the loss is scaled by 2^lossScaleLog2: below half the smallest subnormal or above the maximum, subnormal, or normal. */
export function gradientShares(f: FloatFormat, lossScaleLog2: number): GradientShare {
  const lim = limits(f);
  const zero = Math.log10(lim.minSub / 2);
  const sub = Math.log10(lim.minNormal);
  const top = Math.log10(lim.max);
  const shift = lossScaleLog2 * Math.log10(2);
  let nz = 0;
  let ns = 0;
  for (const lg of GRADIENTS) {
    const v = lg + shift;
    if (v < zero || v > top) nz++;
    else if (v < sub) ns++;
  }
  const n = GRADIENTS.length;
  return { zeroOrOverflow: nz / n, subnormal: ns / n, normal: 1 - (nz + ns) / n };
}

/** A number as the figure prints it: plain between 0.001 and 100,000, otherwise "d.ddd × 10^k". */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? "∞" : "NaN";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(3).replace(/e\+?(-?\d+)/, (_, k) => " × 10" + sup(Number(k)));
  return String(+v.toPrecision(6));
}

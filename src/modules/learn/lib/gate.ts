import { makeRng } from "@/modules/learn/lib/rng";

/**
 * The gate on simulated items (lesson W5): paired differences, z = mean / SE, the verdict ladder, and how often an edit that does
 * nothing gets through when many are tried. Pure functions over seeded draws.
 */
export type Paired = { n: number; mean: number; sd: number; se: number; z: number; up: number; down: number };

/** Mean, SE = sd (ddof 1) / sqrt(n), z = mean / SE, and how many items moved each way. */
export function paired(d: readonly number[]): Paired {
  const n = d.length;
  if (n < 2) return { n, mean: 0, sd: 0, se: 0, z: 0, up: 0, down: 0 };
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const se = sd / Math.sqrt(n);
  return { n, mean, sd, se, z: se > 0 ? mean / se : 0, up: d.filter((x) => x > 0).length, down: d.filter((x) => x < 0).length };
}

export type Verdict = "regressed" | "not_significant" | "confirmed";
/** z <= -2 regressed, z >= 2 confirmed, otherwise not significant. */
export const verdictOf = (z: number): Verdict => (z <= -2 ? "regressed" : z < 2 ? "not_significant" : "confirmed");

/** FNV-1a, 32 bit: any hash that ignores an item's content splits a suite the same way. */
export function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
/** True for the items the hash sends to the held-out half. */
export const isHeldOut = (i: number): boolean => (fnv(`item-${i}`) & 1) === 1;

/** n items with true effect mu and per-item noise sigma, split by hash into a selection and a held-out half. */
export function gateDraw(mu: number, sigma: number, n: number, seed: number): { sel: number[]; held: number[]; stats: Paired } {
  const r = makeRng(500 + seed);
  const sel: number[] = [];
  const held: number[] = [];
  for (let i = 0; i < n; i++) (isHeldOut(i) ? held : sel).push(mu + sigma * r.normal());
  return { sel, held, stats: paired(held) };
}

/** How many simulated suites to run: 1,000 at the default size, fewer when n x k makes each one expensive (never under 400). */
export const gateReps = (n: number, k: number): number => Math.max(400, Math.min(1000, Math.round(1_200_000 / ((n / 2) * (k + 2)))));

/** The normal tail above z = 2. */
export const TAIL_2 = 0.02275;

/**
 * How often an edit that does nothing passes (z >= 2), over `reps` simulated suites: one null judged on the held-out half; the best
 * of k nulls judged on the half it was chosen on; and that same best judged afterwards on the held-out half.
 */
export function falsePositives(n: number, k: number, sigma: number, reps = 240): { one: number; sel: number; held: number; reps: number; theory: number } {
  let nS = 0;
  for (let i = 0; i < n; i++) if (!isHeldOut(i)) nS++;
  const nH = n - nS;
  const r = makeRng(77 + n * 131 + k);
  const z = (m: number) => paired(Array.from({ length: m }, () => sigma * r.normal())).z;
  let one = 0;
  let sel = 0;
  let held = 0;
  for (let rep = 0; rep < reps; rep++) {
    if (z(nH) >= 2) one++;
    let best = -Infinity;
    for (let c = 0; c < k; c++) best = Math.max(best, z(nS));
    if (best >= 2) sel++;
    if (z(nH) >= 2) held++;
  }
  return { one: one / reps, sel: sel / reps, held: held / reps, reps, theory: 1 - Math.pow(1 - TAIL_2, k) };
}

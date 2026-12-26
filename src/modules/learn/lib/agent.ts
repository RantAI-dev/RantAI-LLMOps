import { fnv, paired } from "@/modules/learn/lib/gate";
import { makeRng } from "@/modules/learn/lib/rng";

/**
 * A suite of 64 short questions with five candidate answers each, as logits (lesson W6). Most items the base model already gets right,
 * softly (it is under-confident); one item in six it gets wrong. A candidate edit is a function of the logits and is measured by the
 * paired gain on the right answer's log-probability, the first-choice rate, and the KL from the base on neutral text.
 */
export type Item = { lg: number[]; kindA: boolean; side: number; held: boolean; noise: number[] };
export type Ref = { lg: number[]; leak: number; noise: number[] };
export type World = { items: Item[]; ref: Ref[] };
export type Measure = { gainSel: number; gainHeld: number; zHeld: number; top1Sel: number; top1Held: number; top1Base: number; top1After: number; kl: number };
type Edit = (lg: number[], it: Item | Ref, isRef?: boolean) => number[];

export function agentWorld(seed: number): World {
  const r = makeRng(900 + seed);
  const N = 64;
  const K = 5;
  const items: Item[] = [];
  for (let i = 0; i < N; i++) {
    const kindA = i % 6 === 0;
    const lg = [kindA ? -0.2 + 0.3 * r.normal() : 0.75 + 0.45 * r.normal()];
    for (let k = 1; k < K; k++) lg.push(0.35 * r.normal());
    items.push({ lg, kindA, side: r.normal(), held: (fnv(`q${i}`) & 1) === 1, noise: Array.from({ length: K }, () => r.normal()) });
  }
  const ref: Ref[] = [];
  for (let i = 0; i < 40; i++) ref.push({ lg: Array.from({ length: 8 }, () => r.normal()), leak: r.int(8), noise: Array.from({ length: 8 }, () => r.normal()) });
  return { items, ref };
}

export const logSoftmax = (lg: readonly number[]): number[] => {
  const m = Math.max(...lg);
  const ls = Math.log(lg.reduce((s, x) => s + Math.exp(x - m), 0));
  return lg.map((x) => x - m - ls);
};
const argmax = (a: readonly number[]) => a.reduce((b, x, i) => (x > a[b] ? i : b), 0);

export function measure(w: World, f: Edit): Measure {
  const sel: number[] = [];
  const held: number[] = [];
  const t = { s0: 0, s1: 0, h0: 0, h1: 0, ns: 0, nh: 0 };
  for (const it of w.items) {
    const nb = f(it.lg, it, false);
    const gain = logSoftmax(nb)[0] - logSoftmax(it.lg)[0];
    const half = it.held ? "h" : "s";
    (it.held ? held : sel).push(gain);
    t[`${half}0`] += argmax(it.lg) === 0 ? 1 : 0;
    t[`${half}1`] += argmax(nb) === 0 ? 1 : 0;
    t[`n${half}`]++;
  }
  let kl = 0;
  for (const rf of w.ref) {
    const a = logSoftmax(rf.lg);
    const b = logSoftmax(f(rf.lg, rf, true));
    for (let k = 0; k < a.length; k++) kl += Math.exp(a[k]) * (a[k] - b[k]);
  }
  const ps = paired(sel);
  const ph = paired(held);
  return {
    gainSel: ps.mean,
    gainHeld: ph.mean,
    zHeld: ph.z,
    top1Sel: (t.s1 - t.s0) / t.ns,
    top1Held: (t.h1 - t.h0) / t.nh,
    top1Base: t.h0 / t.nh,
    top1After: t.h1 / t.nh,
    kl: Math.max(0, kl / w.ref.length),
  };
}

/** The candidates: nothing, a temperature (one scalar on every logit), a capability edit, and a random edit of size eps. */
export const CAND = {
  none: (): Edit => (lg) => lg.slice(),
  temp: (tau: number): Edit => (lg) => lg.map((x) => x * tau),
  cap:
    (s: number): Edit =>
    (lg, it, isRef) =>
      isRef ? lg.map((x, k) => (k === (it as Ref).leak ? x + 0.2 * s : x)) : lg.map((x, k) => (k === 0 ? x + ((it as Item).kindA ? s : 0.12 * s * (it as Item).side) : x)),
  rnd:
    (eps: number): Edit =>
    (lg, it) =>
      lg.map((x, k) => x + eps * it.noise[k]),
};

export type Scene = { world: World; rnd: Measure[]; tPath: Measure[]; cPath: Measure[] };
/** Everything that does not depend on the sliders: 14 random edits and the two paths (temperature 0.5 to 3, capability edit 0 to 3). */
export function buildScene(seed: number): Scene {
  const world = agentWorld(seed);
  const rnd = Array.from({ length: 14 }, (_, j) => measure(world, CAND.rnd(0.05 + (0.55 * j) / 13)));
  const tPath: Measure[] = [];
  for (let k = 0; k <= 25; k++) tPath.push(measure(world, CAND.temp(0.5 + k * 0.1)));
  const cPath: Measure[] = [];
  for (let k = 0; k <= 30; k++) cPath.push(measure(world, CAND.cap(k * 0.1)));
  return { world, rnd, tPath, cPath };
}

export type Objective = "harm" | "gain" | "top1";
/** What each objective maximises when it picks a candidate. */
export const score = (obj: Objective, m: Measure): number => (obj === "harm" ? -m.kl : obj === "gain" ? m.gainSel : m.top1Sel - 1e-3 * m.kl);

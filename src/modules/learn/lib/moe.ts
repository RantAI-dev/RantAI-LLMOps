import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Lesson E3: a router over eight experts and a budget of experts kept in memory. The router's scores are NOT from a trained
 * network: they are a slow wave plus a little seeded noise, so that which expert is wanted drifts from token to token the way
 * it does in a real router. What is computed from them is real: the top-k choice, the load penalty, and a least-recently-used
 * cache of experts with its hits, loads and evictions counted.
 */
export const MOE = { experts: 8, tokens: 22, seed: 7 } as const;

export type Routed = { expert: number; p: number; /** share of the token's output, the chosen experts' probabilities renormalised */ w: number };
export type MoeStep = { chosen: Routed[]; hits: number; loads: number; evictions: number; load: number[] };

/** Softmax over the scores, then the `k` most probable experts with their renormalised weights. */
export function route(scores: readonly number[], k: number): { p: number[]; chosen: Routed[] } {
  const m = Math.max(...scores);
  const e = scores.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  const p = e.map((x) => x / s);
  const top = p.map((v, i) => [i, v] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k);
  const tot = top.reduce((a, b) => a + b[1], 0) || 1;
  return { p, chosen: top.map(([expert, v]) => ({ expert, p: v, w: v / tot })) };
}

/** The whole run: for each token, who was chosen and what the cache of `budget` resident experts had counted so far. */
export function simulateMoe(topk: number, budget: number, balance: boolean): MoeStep[] {
  const NE = MOE.experts;
  const NT = MOE.tokens;
  const r = makeRng(MOE.seed);
  const load = new Array<number>(NE).fill(0);
  // resident experts, oldest use first; a miss evicts the head
  let resident: number[] = Array.from({ length: Math.min(budget, NE) }, (_, e) => e);
  let hits = 0;
  let loads = 0;
  let evictions = 0;
  const steps: MoeStep[] = [];
  for (let i = 0; i < NT; i++) {
    const scores = Array.from({ length: NE }, (_, e) => {
      const base = Math.sin(i * 0.9 + e * 2.1) * 1.4 + (r.next() - 0.5) * 0.5;
      return balance ? base - load[e] * 0.6 : base;
    });
    const { chosen } = route(scores, topk);
    for (const ch of chosen) {
      load[ch.expert] += ((1 / NT) * NE) / topk;
      if (resident.includes(ch.expert)) {
        hits++;
        resident = resident.filter((x) => x !== ch.expert);
        resident.push(ch.expert);
      } else {
        loads++;
        if (resident.length >= budget) {
          resident.shift();
          evictions++;
        }
        resident.push(ch.expert);
      }
    }
    steps.push({ chosen, hits, loads, evictions, load: [...load] });
  }
  return steps;
}

/** Busiest expert's work over the quietest's (a spread of 1 is perfect balance). */
export const loadSpread = (load: readonly number[]): number => Math.max(...load) / (Math.min(...load) + 1e-9);

import { MICRO_NAMES, MICRO_OBJECTS, MICRO_VERBS, MICRO_VOCAB, microEncode } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, nextLogits, type MicroParams } from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";
import { drawIndex, softmaxT } from "@/modules/learn/lib/sampling";

/**
 * Lessons D7 and D9: sampling answers from the course's trained micro model and checking each one by machine. The checker is
 * the grammar of the model's little world: a name, a verb, "the", an object.
 */
export const isWellFormed = (words: readonly string[]): boolean =>
  words.length >= 4 &&
  (MICRO_NAMES as readonly string[]).includes(words[0]) &&
  (MICRO_VERBS as readonly string[]).includes(words[1]) &&
  words[2] === "the" &&
  (MICRO_OBJECTS as readonly string[]).includes(words[3]);

/** Each prompt is a finished sentence, so the next thing written is a new sentence of the corpus: a plain one, or a ledger. */
export const PROMPTS = ["ana reads the book .", "ben mends the lamp .", "cy sells the map ."] as const;

/** Draws `n` words after `prompt` at `temperature` (seeded) and returns just the new words. */
export function draw(params: MicroParams, prompt: string, n: number, temperature: number, seed: number): string[] {
  const ids = microEncode(prompt);
  const r = makeRng(seed);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = drawIndex(softmaxT(nextLogits(MICRO_CONFIG, params, ids), temperature), r.next());
    ids.push(id);
    out.push(MICRO_VOCAB[id]);
  }
  return out;
}

export type Attempt = { prompt: number; draw: number; words: string[]; ok: boolean };
export type RlvrResult = {
  /** The first draws of the first six prompts, draw 1 of every prompt before draw 2, for display. */
  rows: Attempt[];
  /** Share of ALL the draws (every prompt, all `RLVR.draws` of them) that pass. Equals `curve[0][1]`. */
  rate: number;
  /** pass@k for k = 1..16: the unbiased estimator from the n = 16 draws of each prompt, averaged over the prompts. */
  curve: [number, number][];
};

export const RLVR = { prompts: 24, draws: 16 } as const;

/** All draws for every prompt at one temperature (the expensive part, independent of k). */
export function drawAll(params: MicroParams, temperature: number): Attempt[][] {
  const all: Attempt[][] = [];
  for (let p = 0; p < RLVR.prompts; p++) {
    const row: Attempt[] = [];
    for (let i = 0; i < RLVR.draws; i++) {
      const words = draw(params, PROMPTS[p % PROMPTS.length], 4, temperature, (100 + p) * 31 + i);
      row.push({ prompt: p, draw: i, words, ok: isWellFormed(words) });
    }
    all.push(row);
  }
  return all;
}

/**
 * What the figure shows. The curve is the unbiased estimator (n = 16 draws, c correct, 1 - C(n-c, k) / C(n, k)) averaged over the
 * prompts, so its first point is exactly the share of all draws that pass. `k` only decides how many draws per prompt are listed.
 */
export function summarise(all: Attempt[][], k: number): RlvrResult {
  let pass = 0;
  let tot = 0;
  const curve: [number, number][] = [];
  for (let kk = 1; kk <= RLVR.draws; kk++) curve.push([kk, 0]);
  const rows: Attempt[] = [];
  for (const row of all) {
    const c = row.filter((a) => a.ok).length;
    pass += c;
    tot += row.length;
    for (let kk = 1; kk <= RLVR.draws; kk++) curve[kk - 1][1] += passAtK(row.length, c, kk) / all.length;
    for (const a of row) if (a.prompt < 6 && a.draw < k) rows.push(a);
  }
  rows.sort((x, y) => x.draw - y.draw || x.prompt - y.prompt);
  return { rows, rate: tot ? pass / tot : 0, curve };
}

/** The unbiased pass@k estimator from n samples with c correct: 1 - C(n-c, k) / C(n, k). */
export function passAtK(n: number, c: number, k: number): number {
  if (n - c < k) return 1;
  let prod = 1;
  for (let i = n - c + 1; i <= n; i++) prod *= 1 - k / i;
  return 1 - prod;
}

export type EvalSpread = { runs: number[]; mean: number; sd: number; se: number; per: number };
export const EVAL_RUNS = 20;
export const EVAL_PROMPT = "ana reads the book .";

/**
 * D9: the same task, twenty independent runs (only the seed differs) of `per` items each. Item i of run r always uses the
 * same seed, so asking for more items per run only adds items: the ones already drawn are kept.
 */
export class EvalTask {
  private oks: boolean[][] = Array.from({ length: EVAL_RUNS }, () => []);
  private readonly params: MicroParams;
  private readonly temperature: number;
  constructor(params: MicroParams, temperature: number) {
    this.params = params;
    this.temperature = temperature;
  }
  result(per: number): EvalSpread {
    const runs: number[] = [];
    for (let run = 0; run < EVAL_RUNS; run++) {
      const ok = this.oks[run];
      for (let i = ok.length; i < per; i++) ok.push(isWellFormed(draw(this.params, EVAL_PROMPT, 4, this.temperature, run * 7919 + i * 131 + 1)));
      runs.push(ok.slice(0, per).filter(Boolean).length / per);
    }
    const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
    const sd = Math.sqrt(runs.reduce((a, b) => a + (b - mean) ** 2, 0) / runs.length);
    // the half-width of the interval a single run of `per` items would give, from the binomial itself
    const se = Math.sqrt(Math.max(1e-9, (mean * (1 - mean)) / per));
    return { runs, mean, sd, se, per };
  }
}

export const evalRuns = (params: MicroParams, per: number, temperature: number): EvalSpread => new EvalTask(params, temperature).result(per);

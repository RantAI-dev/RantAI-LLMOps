import { buildNgram, type NgramModel } from "@/modules/learn/lib/ngram";
import { MICRO_CORPORA, MICRO_VOCAB, makeMicroStream, microEncode } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, nextLogits, type MicroParams } from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";
import { drawIndex, softmaxT } from "@/modules/learn/lib/sampling";

/**
 * Lesson E4: speculative decoding with a real drafter and a real target. The drafter is a trigram table (two words of context)
 * counted over the course's training text with `ngram.ts`; the target is the course's transformer. One "pass" of the target
 * scores every drafted position at once (here one forward pass over the prompt plus the draft), keeps the matching prefix, and
 * adds one token of its own, so a pass commits between 1 and k + 1 tokens.
 */
const V = MICRO_CONFIG.vocab;
let drafter: NgramModel | null = null;

/** The trigram table over the training stream (built on first use). */
export function trigramDrafter(): NgramModel {
  if (!drafter) {
    const s = makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
    drafter = buildNgram(Array.from(s.tokens, (t) => MICRO_VOCAB[t]), 2);
  }
  return drafter;
}

/** The drafter's distribution over the next word given the last two (uniform when it has never seen them). */
export function draftDist(seq: readonly number[]): number[] {
  const ng = trigramDrafter();
  const row = ng.table.get(seq.slice(-2).map((t) => MICRO_VOCAB[t]).join(" "));
  const out = new Array<number>(V).fill(0);
  if (!row) return out.fill(1 / V);
  let tot = 0;
  for (const c of row.values()) tot += c;
  for (const [w, c] of row) out[MICRO_VOCAB.indexOf(w)] = c / tot;
  return out;
}

const argmax = (a: ArrayLike<number>): number => {
  let b = 0;
  for (let i = 1; i < a.length; i++) if (a[i] > a[b]) b = i;
  return b;
};

export type Mark = { id: number; word: string; ok: boolean; /** the target's own choice at this position */ want: string; ratio: number | null };
export type Pass = { marks: Mark[]; accepted: number; /** tokens the pass adds to the text: the accepted prefix plus the target's own token */ committed: number[] };

export type SpecMode = "greedy" | "sampled";

/**
 * One pass. The drafter proposes `k` words one after another (sampled from its table); the target then scores them all at once.
 * "greedy": a word is kept while it is the target's top choice. "sampled": it is kept with probability min(1, p/q) (p the
 * target's, q the drafter's probability of that word); on a rejection the replacement comes from the normalised leftover
 * max(0, p - q), which makes the stream distributed exactly as the target's own sampling.
 */
export function specPass(params: MicroParams, seq: readonly number[], k: number, mode: SpecMode, rand: () => number): Pass {
  const draft: number[] = [];
  let ctx = [...seq];
  for (let i = 0; i < k; i++) {
    const id = drawIndex(draftDist(ctx), rand());
    draft.push(id);
    ctx = [...ctx, id];
  }
  const marks: Mark[] = [];
  const committed: number[] = [];
  let accepted = 0;
  let correction: number | null = null;
  ctx = [...seq];
  for (let i = 0; i < k; i++) {
    const logits = nextLogits(MICRO_CONFIG, params, ctx);
    const best = argmax(logits);
    const p = softmaxT(logits, 1);
    const q = draftDist(ctx);
    let ok: boolean;
    let ratio: number | null = null;
    if (mode === "sampled") {
      ratio = Math.min(1, p[draft[i]] / Math.max(1e-9, q[draft[i]]));
      ok = rand() < ratio;
      if (!ok) {
        const left = p.map((pv, j) => Math.max(0, pv - q[j]));
        const z = left.reduce((a, b) => a + b, 0);
        correction = drawIndex(z > 0 ? left.map((v) => v / z) : p, rand());
      }
    } else {
      ok = best === draft[i];
      if (!ok) correction = best;
    }
    marks.push({ id: draft[i], word: MICRO_VOCAB[draft[i]], ok, want: MICRO_VOCAB[best], ratio });
    if (!ok) break;
    accepted++;
    committed.push(draft[i]);
    ctx = [...ctx, draft[i]];
  }
  if (correction === null) {
    // every guess held: the same pass also scored the position after the last one, so the target's own next token comes free
    const logits = nextLogits(MICRO_CONFIG, params, ctx);
    correction = mode === "sampled" ? drawIndex(softmaxT(logits, 1), rand()) : argmax(logits);
  }
  committed.push(correction);
  return { marks, accepted, committed };
}

/** Plain greedy decoding of `n` words, one target pass each: what speculative greedy decoding has to reproduce. */
export function greedyContinue(params: MicroParams, seq: readonly number[], n: number): number[] {
  const ctx = [...seq];
  for (let i = 0; i < n; i++) ctx.push(argmax(nextLogits(MICRO_CONFIG, params, ctx)));
  return ctx.slice(seq.length);
}

/** Greedy speculative decoding of (at least) `n` words; returns the first `n` words it commits and the passes it used. */
export function speculateGreedy(params: MicroParams, seq: readonly number[], n: number, k: number, seed: number): { words: number[]; passes: number } {
  const r = makeRng(seed);
  const ctx = [...seq];
  let passes = 0;
  while (ctx.length - seq.length < n) {
    ctx.push(...specPass(params, ctx, k, "greedy", r.next).committed);
    passes++;
  }
  return { words: ctx.slice(seq.length, seq.length + n), passes };
}

export const SPEC_PROMPTS = ["ana reads the book .", "ben mends the lamp .", "cy sells the map ."] as const;
export const SPEC_RUNS = 14;

export type SpecRun = { prompt: string; pass: Pass };
/** The figure's runs: 14 passes from three prompts, seeded by the run number. */
export function specRuns(params: MicroParams, k: number, mode: SpecMode, run: number): { runs: SpecRun[]; perPass: number } {
  const runs: SpecRun[] = [];
  let committed = 0;
  for (let i = 0; i < SPEC_RUNS; i++) {
    const prompt = SPEC_PROMPTS[i % SPEC_PROMPTS.length];
    const r = makeRng(run * 1000 + i);
    const pass = specPass(params, microEncode(prompt), k, mode, r.next);
    runs.push({ prompt, pass });
    committed += pass.committed.length;
  }
  return { runs, perPass: committed / SPEC_RUNS };
}

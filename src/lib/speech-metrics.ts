/**
 * Scoring for a speech-recognition (ASR) eval.
 *
 * WER and CER here are CORPUS rates: the sum of edits over the sum of reference words (or characters), not
 * the mean of per-utterance rates. A short utterance with one wrong word out of one is 100% on its own, but
 * it must not weigh as much as a ten-word one. This is the convention of jiwer and the Whisper paper.
 *
 * Normalisation (applied to the reference AND the transcript, so a model is never punished for a capital
 * letter or a comma): NFKC, lower case, every run of characters that is not a letter or a number becomes one
 * space, trim. Numbers are NOT converted to words, so "2026" and "dua ribu dua puluh enam" differ. The UI says so.
 *
 * Pure and deterministic (no Node or browser APIs): a stored run can be re-scored for free. The same
 * algorithm lives in `trainers/whisper-asr-train/asr_train_utils.py`; both read
 * `trainers/whisper-asr-train/fixtures/wer_cases.json`, so the numbers cannot drift apart.
 */

export type EditCounts = { hits: number; sub: number; del: number; ins: number };

export type UttScore = {
  /** Word error rate of this one utterance (edits / reference words). 0 when the reference is empty. */
  wer: number;
  cer: number;
  sub: number;
  del: number;
  ins: number;
  refWords: number;
  refChars: number;
  wordEdits: number;
  charEdits: number;
};

export type CorpusScore = {
  wer: number;
  cer: number;
  sub: number;
  del: number;
  ins: number;
  refWords: number;
  refChars: number;
};

/** NFKC, lower case, anything but a letter or a number becomes a space, spaces collapsed and trimmed. */
export function normalizeTranscript(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Levenshtein distance with a backtrace that says how many hits, substitutions, deletions and insertions the
 * cheapest alignment has. Ties are resolved the same way in Python: diagonal (hit, then substitution) first,
 * then deletion, then insertion, walking back from the end.
 */
export function editCounts<T>(ref: readonly T[], hyp: readonly T[]): EditCounts {
  const n = ref.length;
  const m = hyp.length;
  if (n === 0) return { hits: 0, sub: 0, del: 0, ins: m };
  if (m === 0) return { hits: 0, sub: 0, del: n, ins: 0 };
  const w = m + 1;
  const d = new Uint32Array((n + 1) * w);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) {
    d[i * w] = i;
    for (let j = 1; j <= m; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      d[i * w + j] = Math.min(d[(i - 1) * w + j - 1]! + cost, d[(i - 1) * w + j]! + 1, d[i * w + j - 1]! + 1);
    }
  }
  let i = n;
  let j = m;
  let hits = 0;
  let sub = 0;
  let del = 0;
  let ins = 0;
  while (i > 0 || j > 0) {
    const cur = d[i * w + j]!;
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1] && cur === d[(i - 1) * w + j - 1]!) {
      hits++;
      i--;
      j--;
    } else if (i > 0 && j > 0 && cur === d[(i - 1) * w + j - 1]! + 1) {
      sub++;
      i--;
      j--;
    } else if (i > 0 && cur === d[(i - 1) * w + j]! + 1) {
      del++;
      i--;
    } else {
      ins++;
      j--;
    }
  }
  return { hits, sub, del, ins };
}

const words = (s: string): string[] => (s === "" ? [] : s.split(" "));

/** Score one transcript against its reference. WER over words, CER over code points (spaces count). */
export function scoreUtterance(ref: string, hyp: string): UttScore {
  const r = normalizeTranscript(ref);
  const h = normalizeTranscript(hyp);
  const rw = words(r);
  const hw = words(h);
  const wc = editCounts(rw, hw);
  const rc = Array.from(r);
  const hc = Array.from(h);
  const cc = editCounts(rc, hc);
  const wordEdits = wc.sub + wc.del + wc.ins;
  const charEdits = cc.sub + cc.del + cc.ins;
  return {
    wer: rw.length ? wordEdits / rw.length : 0,
    cer: rc.length ? charEdits / rc.length : 0,
    sub: wc.sub,
    del: wc.del,
    ins: wc.ins,
    refWords: rw.length,
    refChars: rc.length,
    wordEdits,
    charEdits,
  };
}

/** Corpus WER/CER: the sums of edits over the sums of reference lengths. */
export function corpusScore(cases: readonly UttScore[]): CorpusScore {
  let sub = 0;
  let del = 0;
  let ins = 0;
  let refWords = 0;
  let refChars = 0;
  let charEdits = 0;
  for (const c of cases) {
    sub += c.sub;
    del += c.del;
    ins += c.ins;
    refWords += c.refWords;
    refChars += c.refChars;
    charEdits += c.charEdits;
  }
  return {
    wer: refWords ? (sub + del + ins) / refWords : 0,
    cer: refChars ? charEdits / refChars : 0,
    sub,
    del,
    ins,
    refWords,
    refChars,
  };
}

/** Small seeded PRNG (mulberry32): the bootstrap is reproducible from its seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PairedDelta = {
  /** Corpus error rate(b) - rate(a), WER by default and CER with `metric: "cer"`. Negative: b is better. */
  delta: number;
  /** 95% bootstrap interval of the delta. */
  low: number;
  high: number;
  /** Utterances where b needed fewer / more / the same number of edits (words, or characters for CER) as a. */
  better: number;
  worse: number;
  same: number;
};

export const BOOTSTRAP_ITERATIONS = 1000;
export const BOOTSTRAP_SEED = 3407;

/**
 * Paired bootstrap of the WER difference between two runs over the SAME utterances (a[i] and b[i] are the same
 * clip). Each iteration draws n utterances with replacement and recomputes both corpus WERs on that draw, so
 * the interval reflects which clips happened to be in the set. 95% interval = 2.5th and 97.5th percentile.
 * `metric: "cer"` does the same over character edits (the text-to-speech eval's main score); the default is WER.
 */
export function pairedBootstrapDelta(
  a: readonly UttScore[],
  b: readonly UttScore[],
  opts: { iterations?: number; seed?: number; metric?: "wer" | "cer" } = {}
): PairedDelta {
  if (a.length !== b.length) throw new Error("pairedBootstrapDelta needs runs of the same length");
  const cer = opts.metric === "cer";
  const edits = (u: UttScore) => (cer ? u.charEdits : u.wordEdits);
  const refLen = (u: UttScore) => (cer ? u.refChars : u.refWords);
  const n = a.length;
  const iterations = opts.iterations ?? BOOTSTRAP_ITERATIONS;
  const rand = mulberry32(opts.seed ?? BOOTSTRAP_SEED);
  let better = 0;
  let worse = 0;
  let same = 0;
  let aEdits = 0;
  let bEdits = 0;
  let refWords = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    aEdits += edits(x);
    bEdits += edits(y);
    refWords += refLen(x);
    if (edits(y) < edits(x)) better++;
    else if (edits(y) > edits(x)) worse++;
    else same++;
  }
  const delta = refWords ? (bEdits - aEdits) / refWords : 0;
  if (n === 0) return { delta: 0, low: 0, high: 0, better, worse, same };
  const draws: number[] = [];
  for (let it = 0; it < iterations; it++) {
    let ae = 0;
    let be = 0;
    let rw = 0;
    for (let k = 0; k < n; k++) {
      const idx = Math.floor(rand() * n);
      ae += edits(a[idx]!);
      be += edits(b[idx]!);
      rw += refLen(a[idx]!);
    }
    draws.push(rw ? be / rw - ae / rw : 0);
  }
  draws.sort((p, q) => p - q);
  const at = (q: number) => draws[Math.min(draws.length - 1, Math.max(0, Math.floor(q * draws.length)))]!;
  return { delta, low: at(0.025), high: at(0.975), better, worse, same };
}

// -------------------------------------------------------------------------------------------------
// Comparing two stored runs
// -------------------------------------------------------------------------------------------------

/** What `compareAsrRuns` needs from a stored case: the score fields plus what is shown in the table. */
export type AsrCaseLike = UttScore & { id: number; audio: string; gold: string; pred: string; error?: string };

export type AsrRunLike = { setId: string; model: string; cases?: AsrCaseLike[] };

export type AsrCasePair = {
  id: number;
  audio: string;
  gold: string;
  a: string;
  b: string;
  werA: number;
  werB: number;
};

export type AsrComparison = {
  deltaWer: number;
  deltaCer: number;
  ci: { low: number; high: number };
  better: number;
  worse: number;
  same: number;
  /** Utterances scored in both runs (an error in either run drops the clip from both). */
  rows: number;
  topImproved: AsrCasePair[];
  topWorsened: AsrCasePair[];
  verdict: "better" | "worse" | "no clear difference";
};

export class AsrCompareError extends Error {}

/**
 * Compare run `b` (usually the fine-tune) against run `a` (usually the base) on the same set. Refused when the
 * sets differ: two numbers from different clips say nothing about the models. The verdict is "better" only when
 * the whole 95% interval of the WER difference is below zero, "worse" only when it is all above.
 */
export function compareAsrRuns(a: AsrRunLike, b: AsrRunLike): AsrComparison {
  if (a.setId !== b.setId) throw new AsrCompareError("These runs used different test sets, so they cannot be compared.");
  const byIdB = new Map<number, AsrCaseLike>();
  for (const c of b.cases ?? []) if (!c.error) byIdB.set(c.id, c);
  const pa: AsrCaseLike[] = [];
  const pb: AsrCaseLike[] = [];
  for (const c of a.cases ?? []) {
    const other = byIdB.get(c.id);
    if (c.error || !other) continue;
    pa.push(c);
    pb.push(other);
  }
  if (pa.length === 0) throw new AsrCompareError("The two runs have no scored clips in common.");
  const boot = pairedBootstrapDelta(pa, pb);
  const sa = corpusScore(pa);
  const sb = corpusScore(pb);
  const pairs: AsrCasePair[] = pa.map((c, i) => ({
    id: c.id,
    audio: c.audio,
    gold: c.gold,
    a: c.pred,
    b: pb[i]!.pred,
    werA: c.wer,
    werB: pb[i]!.wer,
  }));
  const improved = [...pairs].filter((p) => p.werB < p.werA).sort((x, y) => x.werB - x.werA - (y.werB - y.werA) || x.id - y.id);
  const worsened = [...pairs].filter((p) => p.werB > p.werA).sort((x, y) => y.werB - y.werA - (x.werB - x.werA) || x.id - y.id);
  return {
    deltaWer: sb.wer - sa.wer,
    deltaCer: sb.cer - sa.cer,
    ci: { low: boot.low, high: boot.high },
    better: boot.better,
    worse: boot.worse,
    same: boot.same,
    rows: pa.length,
    topImproved: improved.slice(0, 5),
    topWorsened: worsened.slice(0, 5),
    verdict: boot.high < 0 ? "better" : boot.low > 0 ? "worse" : "no clear difference",
  };
}

// -------------------------------------------------------------------------------------------------
// Comparing two stored text-to-speech runs
// -------------------------------------------------------------------------------------------------

/** What `compareTtsRuns` needs from a stored case: the round-trip score plus what the table shows. */
export type TtsCaseLike = UttScore & { id: number; text: string; hyp: string; error?: string };

export type TtsRunLike = { setId: string; judgeModel: string; model: string; cases?: TtsCaseLike[] };

export type TtsCasePair = {
  id: number;
  text: string;
  a: string;
  b: string;
  cerA: number;
  cerB: number;
};

export type TtsComparison = {
  deltaCer: number;
  deltaWer: number;
  /** 95% bootstrap interval of the CER difference. */
  ci: { low: number; high: number };
  better: number;
  worse: number;
  same: number;
  /** Sentences scored in both runs (an error in either run drops the sentence from both). */
  rows: number;
  topImproved: TtsCasePair[];
  topWorsened: TtsCasePair[];
  verdict: "better" | "worse" | "no clear difference";
};

export class TtsCompareError extends Error {}

/**
 * Compare run `b` (usually the fine-tune) against run `a` (usually the base voice) on the same text set. The
 * numbers are round-trip character error rates: the speech is transcribed by the SAME judge model, so a different
 * judge or a different set says nothing about the voices and is refused. The verdict is "better" only when the
 * whole 95% interval of the CER difference is below zero, "worse" only when it is all above.
 */
export function compareTtsRuns(a: TtsRunLike, b: TtsRunLike): TtsComparison {
  if (a.setId !== b.setId) throw new TtsCompareError("These runs used different text sets, so they cannot be compared.");
  if (a.judgeModel !== b.judgeModel) {
    throw new TtsCompareError(`These runs were judged by different speech recognition models (${a.judgeModel} and ${b.judgeModel}), so their scores cannot be compared.`);
  }
  const byIdB = new Map<number, TtsCaseLike>();
  for (const c of b.cases ?? []) if (!c.error) byIdB.set(c.id, c);
  const pa: TtsCaseLike[] = [];
  const pb: TtsCaseLike[] = [];
  for (const c of a.cases ?? []) {
    const other = byIdB.get(c.id);
    if (c.error || !other) continue;
    pa.push(c);
    pb.push(other);
  }
  if (pa.length === 0) throw new TtsCompareError("The two runs have no scored sentences in common.");
  const boot = pairedBootstrapDelta(pa, pb, { metric: "cer" });
  const sa = corpusScore(pa);
  const sb = corpusScore(pb);
  const pairs: TtsCasePair[] = pa.map((c, i) => ({ id: c.id, text: c.text, a: c.hyp, b: pb[i]!.hyp, cerA: c.cer, cerB: pb[i]!.cer }));
  const improved = pairs.filter((p) => p.cerB < p.cerA).sort((x, y) => x.cerB - x.cerA - (y.cerB - y.cerA) || x.id - y.id);
  const worsened = pairs.filter((p) => p.cerB > p.cerA).sort((x, y) => y.cerB - y.cerA - (x.cerB - x.cerA) || x.id - y.id);
  return {
    deltaCer: sb.cer - sa.cer,
    deltaWer: sb.wer - sa.wer,
    ci: { low: boot.low, high: boot.high },
    better: boot.better,
    worse: boot.worse,
    same: boot.same,
    rows: pa.length,
    topImproved: improved.slice(0, 5),
    topWorsened: worsened.slice(0, 5),
    verdict: boot.high < 0 ? "better" : boot.low > 0 ? "worse" : "no clear difference",
  };
}

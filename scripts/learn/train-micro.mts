/**
 * Trains the course's micro transformer from a seed and writes src/modules/learn/figures/micro/weights.json.
 *
 *   node --experimental-strip-types scripts/learn/train-micro.mts [--steps=6000] [--out=<path>] [--seed=1]
 *
 * The model (lib/micro.ts), its corpus (lib/corpus.ts) and the optimiser are the course's own code. The same seed gives
 * the same weights on any machine with the same Node. The script prints which head ended up copying, with its measured
 * scores; the lessons of track C quote only those printed numbers (they are also stored under "meta" in the JSON).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import type { HeadScore, MicroParams } from "@/modules/learn/lib/micro";

const here = new URL(".", import.meta.url);
const lib = (name: string) => new URL(`../../src/modules/learn/lib/${name}`, here).href;
const micro = await import(lib("micro.ts"));
const corpus = await import(lib("corpus.ts"));
const { MICRO_CONFIG, initParams, zeroGrads, lossAndGrad, loss, AdamW, lrAt, forward, headScores, accuracyAt, serializeParams, deserializeParams, microParamCount } = micro;
const { makeMicroStream, MICRO_CORPORA, MICRO_VOCAB, microWindows, microSentence, ledgerPositions } = corpus;

const arg = (name: string, fallback: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const STEPS = Number(arg("steps", "6000"));
const SEED = Number(arg("seed", "1"));
const BATCH = 16;
const PEAK = 3e-3;
const WARMUP = 150;
const CLIP = 1;
const OUT = arg("out", fileURLToPath(new URL("../../src/modules/learn/figures/micro/weights.json", here)));
const cfg = MICRO_CONFIG;

// ---- data
const train = makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
const held = makeMicroStream(MICRO_CORPORA.held.seed, MICRO_CORPORA.held.sentences);
const heldWindows: Int32Array[] = microWindows(held.tokens, cfg.ctx + 1);
let rngState = (SEED * 2654435761) >>> 0;
const rand = () => {
  rngState = (rngState + 0x6d2b79f5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const window = (): Int32Array => {
  const start = Math.floor(rand() * (train.tokens.length - cfg.ctx - 1));
  return train.tokens.slice(start, start + cfg.ctx + 1);
};
const inputs = (w: Int32Array) => w.slice(0, cfg.ctx);
const targets = (w: Int32Array) => w.slice(1, cfg.ctx + 1);

function heldOutLoss(p: MicroParams): number {
  let s = 0;
  for (const w of heldWindows) s += loss(cfg, p, inputs(w), targets(w));
  return s / heldWindows.length;
}

// ---- ledger probes on fresh sentences (seed 13), each fed from its first word
function ledgerSet(count: number) {
  let s = 13 * 7919;
  const r = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids = new Map<string, number>((MICRO_VOCAB as string[]).map((w, i) => [w, i]));
  return Array.from({ length: count }, () => {
    const words: string[] = microSentence(r, "ledger");
    return { words, tokens: words.map((w) => ids.get(w)!) };
  });
}
const ledgers = ledgerSet(300);
function ledgerAccuracy(p: MicroParams, ablate?: [number, number][]) {
  let copy = 0, nCopy = 0, first = 0, close = 0;
  for (const { words, tokens } of ledgers) {
    const pos = ledgerPositions(words);
    const opts = ablate ? { ablate } : undefined;
    copy += accuracyAt(cfg, p, tokens, pos.copy, opts) * pos.copy.length;
    nCopy += pos.copy.length;
    first += accuracyAt(cfg, p, tokens, [pos.first], opts);
    close += accuracyAt(cfg, p, tokens, [pos.close], opts);
  }
  return { copy: copy / nCopy, first: first / ledgers.length, close: close / ledgers.length };
}

// ---- training
const params = initParams(cfg, SEED);
const opt = new AdamW(params);
console.log(`micro transformer: ${microParamCount(cfg)} parameters, ${STEPS} steps, batch ${BATCH}, seed ${SEED}`);
const t0 = Date.now();
let running = 0;
let runningN = 0;
for (let step = 0; step < STEPS; step++) {
  const grads = zeroGrads(params);
  for (let b = 0; b < BATCH; b++) {
    const w = window();
    running += lossAndGrad(cfg, params, grads, inputs(w), targets(w), 1 / BATCH);
    runningN++;
  }
  opt.step(grads, lrAt(step, STEPS, PEAK, WARMUP), CLIP);
  if ((step + 1) % 250 === 0 || step === 0) {
    const acc = ledgerAccuracy(params);
    console.log(`step ${String(step + 1).padStart(5)}  train ${(running / runningN).toFixed(4)}  held-out ${heldOutLoss(params).toFixed(4)}  copy ${acc.copy.toFixed(3)}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    running = 0;
    runningN = 0;
  }
}

// ---- save with rounded weights, then measure everything on exactly what was saved
const serialized = serializeParams(params, 4);
const saved = deserializeParams(serialized);
const heldLoss = heldOutLoss(saved);
const acc = ledgerAccuracy(saved);
const scores = headScores(cfg, saved, ledgers.map((l) => l.tokens));
const best = scores.reduce((a: HeadScore, b: HeadScore) => (b.induction > a.induction ? b : a));
const bestPrev = scores.reduce((a: HeadScore, b: HeadScore) => (b.previousToken > a.previousToken ? b : a));
const ablation = scores.map((s: HeadScore) => ({ layer: s.layer, head: s.head, ...ledgerAccuracy(saved, [[s.layer, s.head]]) }));
let trainLoss = 0;
{
  const probe = makeMicroStream(MICRO_CORPORA.train.seed, 400);
  const ws = microWindows(probe.tokens, cfg.ctx + 1);
  for (const w of ws) trainLoss += loss(cfg, saved, inputs(w), targets(w));
  trainLoss /= ws.length;
}
console.log("\nresults on the saved (rounded) weights");
console.log(`held-out loss ${heldLoss.toFixed(4)} nats, train-corpus loss ${trainLoss.toFixed(4)}`);
console.log(`ledger copy accuracy ${acc.copy.toFixed(3)}, first item after ';' ${acc.first.toFixed(3)}, closing '.' ${acc.close.toFixed(3)}`);
console.log("head scores (previous token, induction, first token) and copy accuracy with that head ablated:");
for (const s of scores) {
  const a = ablation.find((x: { layer: number; head: number }) => x.layer === s.layer && x.head === s.head)!;
  console.log(`  L${s.layer} H${s.head}  prev ${s.previousToken.toFixed(3)}  induction ${s.induction.toFixed(3)}  first ${s.firstToken.toFixed(3)}  ablated copy ${a.copy.toFixed(3)}`);
}
console.log(`copy head: layer ${best.layer} head ${best.head}, induction score ${best.induction.toFixed(3)}; previous-token head: layer ${bestPrev.layer} head ${bestPrev.head}, score ${bestPrev.previousToken.toFixed(3)}`);

const meta = {
  seed: SEED,
  steps: STEPS,
  batch: BATCH,
  peakLearningRate: PEAK,
  warmup: WARMUP,
  gradientClip: CLIP,
  paramCount: microParamCount(cfg),
  corpus: MICRO_CORPORA,
  heldOutLoss: Number(heldLoss.toFixed(4)),
  trainLoss: Number(trainLoss.toFixed(4)),
  ledgerCopyAccuracy: Number(acc.copy.toFixed(4)),
  ledgerFirstAccuracy: Number(acc.first.toFixed(4)),
  ledgerCloseAccuracy: Number(acc.close.toFixed(4)),
  heads: scores.map((s: HeadScore) => ({ layer: s.layer, head: s.head, previousToken: Number(s.previousToken.toFixed(4)), induction: Number(s.induction.toFixed(4)), firstToken: Number(s.firstToken.toFixed(4)) })),
  ablation: ablation.map((a: { layer: number; head: number; copy: number }) => ({ layer: a.layer, head: a.head, copyAccuracy: Number(a.copy.toFixed(4)) })),
  copyHead: { layer: best.layer, head: best.head, induction: Number(best.induction.toFixed(4)) },
  previousTokenHead: { layer: bestPrev.layer, head: bestPrev.head, previousToken: Number(bestPrev.previousToken.toFixed(4)) },
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ config: cfg, vocab: MICRO_VOCAB, params: serialized, meta }));
console.log(`wrote ${OUT}`);
void forward;

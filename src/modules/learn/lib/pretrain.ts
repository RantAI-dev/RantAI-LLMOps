import { MICRO_VOCAB, MICRO_CORPORA, makeMicroStream, microEncode } from "@/modules/learn/lib/corpus";
import {
  AdamW,
  MICRO_CONFIG,
  initParams,
  lossAndGrad,
  lrAt,
  nextLogits,
  zeroGrads,
  type MicroParams,
} from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";
import { drawIndex, softmaxT } from "@/modules/learn/lib/sampling";

/**
 * Lesson D1: the course's micro transformer trained from a random start, by the same loop as the playground of A3: run the
 * model forward, measure how wrong it was, send the error back, step. Same architecture and code as the trained model of
 * track C (lib/micro.ts, 22,048 parameters); only the amount of training differs (this run is a few percent of it).
 * Windows start at the beginning of a sentence of the training corpus.
 */
export const PRETRAIN = { steps: 1500, batch: 4, warmup: 60, clip: 1, seed: 99, dataSeed: 5, chunk: 10 } as const;

let cached: { tokens: Int32Array; starts: number[] } | null = null;
function corpus() {
  cached ??= makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
  return cached;
}

export class PretrainRun {
  readonly cfg = MICRO_CONFIG;
  readonly total = PRETRAIN.steps;
  params: MicroParams;
  step = 0;
  /** Peak learning rate; may be changed while the run goes on. */
  peak: number;
  /** Mean loss of every `chunk` steps: [step, loss]. */
  history: [number, number][] = [];
  /** Mean loss over the last chunk finished. */
  loss = NaN;
  private opt: AdamW;
  private rng: () => number;
  private acc = 0;
  private accN = 0;

  constructor(peak = 0.008, seed: number = PRETRAIN.seed) {
    this.peak = peak;
    this.params = initParams(this.cfg, seed);
    this.opt = new AdamW(this.params);
    const r = makeRng(PRETRAIN.dataSeed);
    this.rng = () => r.next();
  }

  get done(): boolean {
    return this.step >= this.total;
  }
  /** Tokens the model has been shown so far: steps x batch x window. */
  get tokensSeen(): number {
    return this.step * PRETRAIN.batch * this.cfg.ctx;
  }
  get lr(): number {
    return lrAt(Math.min(this.step, this.total - 1), this.total, this.peak, PRETRAIN.warmup);
  }

  one(): void {
    if (this.done) return;
    const { tokens, starts } = corpus();
    const grads = zeroGrads(this.params);
    let sum = 0;
    for (let b = 0; b < PRETRAIN.batch; b++) {
      let s = starts[Math.floor(this.rng() * starts.length)];
      if (s + this.cfg.ctx + 1 > tokens.length) s = starts[0];
      const w = tokens.slice(s, s + this.cfg.ctx + 1);
      sum += lossAndGrad(this.cfg, this.params, grads, w.slice(0, this.cfg.ctx), w.slice(1), 1 / PRETRAIN.batch);
    }
    this.opt.step(grads, this.lr, PRETRAIN.clip);
    this.step++;
    this.acc += sum / PRETRAIN.batch;
    this.accN++;
    if (this.accN === PRETRAIN.chunk || this.done) {
      this.loss = this.acc / this.accN;
      this.history.push([this.step, this.loss]);
      this.acc = 0;
      this.accN = 0;
    }
  }

  /** The model's continuation of a prompt, `n` words, drawn at `temperature` from a fixed seed. */
  sample(prompt: string, n: number, temperature: number, seed: number): string {
    const ids = microEncode(prompt);
    const r = makeRng(seed);
    for (let i = 0; i < n; i++) {
      const logits = nextLogits(this.cfg, this.params, ids);
      ids.push(drawIndex(softmaxT(logits, temperature), r.next()));
    }
    return ids.map((i) => MICRO_VOCAB[i]).join(" ");
  }
}

export type PretrainSample = { step: number; loss: number | null; text: string };
export const SAMPLE_PROMPT = "ana reads the";
/** Steps at which a sample is drawn: close together early, when the text changes fastest. */
export const SAMPLE_AT = [20, 40, 60, 100, 150, 300, 600, 1000, 1500] as const;

/** A run plus what the figure shows around it: the samples drawn at the steps of SAMPLE_AT (newest first) and the processor time spent. */
export class PretrainSession {
  readonly run: PretrainRun;
  readonly samples: PretrainSample[];
  elapsed = 0;
  constructor(peak: number) {
    this.run = new PretrainRun(peak);
    this.samples = [{ step: 0, loss: null, text: this.run.sample(SAMPLE_PROMPT, 7, 0.7, 11) }];
  }
  setPeak(v: number): void {
    this.run.peak = v;
  }
  private take(): void {
    this.samples.unshift({ step: this.run.step, loss: this.run.loss, text: this.run.sample(SAMPLE_PROMPT, 7, 0.7, 11) });
  }
  /** Trains for about `budgetMs` milliseconds of processor time, sampling as it goes. */
  advance(budgetMs: number): void {
    const t0 = performance.now();
    while (performance.now() - t0 < budgetMs && !this.run.done) {
      this.run.one();
      if ((SAMPLE_AT as readonly number[]).includes(this.run.step)) this.take();
    }
    this.elapsed += (performance.now() - t0) / 1000;
  }
}

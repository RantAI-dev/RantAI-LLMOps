import { MICRO_CORPORA, makeMicroStream } from "@/modules/learn/lib/corpus";
import { AdamW, MICRO_CONFIG, forward, initParams, lossAndGrad, softTargets, zeroGrads, type MicroConfig, type MicroParams } from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Lesson D8: two identical small students trained from scratch on the same text. One learns from the right answer only; the
 * other from the teacher's whole distribution, softened by a temperature. The teacher is the course's trained model; the
 * students are half its width. The two runs are seeded identically and step in lockstep on the same batches, and both are scored
 * the same way (plain cross-entropy against the true next word, on held-out text), so the comparison is not an artefact of order.
 */
export const STUDENT: MicroConfig = { ...MICRO_CONFIG, dim: 16, heads: 2, ffn: 32 };
export const DISTILL = { steps: 700, batch: 4, lr: 6e-3, evalEvery: 20, evalWindows: 24, seed: 21, dataSeed: 9 } as const;

type Corpus = { tokens: Int32Array; starts: number[] };
let train: Corpus | null = null;
let held: Int32Array[] | null = null;
function data() {
  train ??= makeMicroStream(MICRO_CORPORA.train.seed, MICRO_CORPORA.train.sentences);
  if (!held) {
    const h = makeMicroStream(MICRO_CORPORA.held.seed, MICRO_CORPORA.held.sentences);
    held = h.starts
      .map((s) => h.tokens.slice(s, s + MICRO_CONFIG.ctx + 1))
      .filter((w) => w.length === MICRO_CONFIG.ctx + 1)
      .slice(0, DISTILL.evalWindows);
  }
  return { train, held };
}

type Student = { params: MicroParams; opt: AdamW; hist: [number, number][] };

export class DistillRun {
  step = 0;
  hard: Student;
  soft: Student;
  readonly teacher: MicroParams;
  private rng: () => number;
  constructor(teacher: MicroParams) {
    this.teacher = teacher;
    const mk = (): Student => {
      const params = initParams(STUDENT, DISTILL.seed);
      return { params, opt: new AdamW(params), hist: [] };
    };
    this.hard = mk();
    this.soft = mk();
    const r = makeRng(DISTILL.dataSeed);
    this.rng = () => r.next();
  }
  get done(): boolean {
    return this.step >= DISTILL.steps;
  }
  /** Cross-entropy against the true next word on held-out text, for either student. */
  heldLoss(p: MicroParams): number {
    const { held: windows } = data();
    let tot = 0;
    for (const w of windows) {
      const tr = forward(STUDENT, p, w.slice(0, STUDENT.ctx));
      for (let t = 0; t < tr.T; t++) {
        let max = -Infinity;
        for (let v = 0; v < STUDENT.vocab; v++) max = Math.max(max, tr.logits[t * STUDENT.vocab + v]);
        let z = 0;
        for (let v = 0; v < STUDENT.vocab; v++) z += Math.exp(tr.logits[t * STUDENT.vocab + v] - max);
        tot += Math.log(z) + max - tr.logits[t * STUDENT.vocab + w[t + 1]];
      }
    }
    return tot / (windows.length * STUDENT.ctx);
  }
  /** One step of both students on the same batch. `temperature` softens the teacher for the second. */
  one(temperature: number): void {
    if (this.done) return;
    const { train: c } = data();
    const wins: Int32Array[] = [];
    for (let b = 0; b < DISTILL.batch; b++) {
      const s = c.starts[Math.floor(this.rng() * c.starts.length)];
      const w = c.tokens.slice(s, s + STUDENT.ctx + 1);
      if (w.length === STUDENT.ctx + 1) wins.push(w);
    }
    for (const [which, st] of [["hard", this.hard], ["soft", this.soft]] as const) {
      const g = zeroGrads(st.params);
      for (const w of wins) {
        const x = w.slice(0, STUDENT.ctx);
        const y = w.slice(1);
        const soft = which === "soft" ? softTargets(MICRO_CONFIG, this.teacher, x, temperature) : undefined;
        lossAndGrad(STUDENT, st.params, g, x, y, 1 / wins.length, soft);
      }
      st.opt.step(g, DISTILL.lr, 1);
    }
    this.step++;
    if (this.step % DISTILL.evalEvery === 0) {
      this.hard.hist.push([this.step, this.heldLoss(this.hard.params)]);
      this.soft.hist.push([this.step, this.heldLoss(this.soft.params)]);
    }
  }
}

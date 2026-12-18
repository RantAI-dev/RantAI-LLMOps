import { describe, expect, it } from "vitest";

import weights from "@/modules/learn/figures/micro/weights.json";
import { MICRO_CORPORA, MICRO_VOCAB, ledgerPositions, makeMicroStream, microDecode, microEncode, microSentence, microWindows } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, accuracyAt, deserializeParams, forward, headScores, loss, microParamCount, nextLogits, paramList, softmaxRow } from "@/modules/learn/lib/micro";

const cfg = MICRO_CONFIG;
const params = deserializeParams(weights.params as never);
const meta = weights.meta;

describe("micro corpus", () => {
  it("has exactly 44 distinct words and round-trips text", () => {
    expect(MICRO_VOCAB).toHaveLength(44);
    expect(new Set(MICRO_VOCAB).size).toBe(44);
    expect(microDecode(microEncode("ledger : iron tin ; iron tin ."))).toBe("ledger : iron tin ; iron tin .");
    expect(() => microEncode("unicorn")).toThrow();
  });

  it("ledger sentences repeat their list, with distinct items", () => {
    let seed = 1;
    const r = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 50; i++) {
      const s = microSentence(r, "ledger");
      const pos = ledgerPositions(s);
      const first = s.slice(2, 2 + pos.n);
      const second = s.slice(pos.first + 1, pos.first + 1 + pos.n);
      expect(second).toEqual(first);
      expect(new Set(first).size).toBe(pos.n);
      expect(s[s.length - 1]).toBe(".");
    }
  });

  it("is reproducible from its seed", () => {
    expect(makeMicroStream(5, 20).tokens).toEqual(makeMicroStream(5, 20).tokens);
    expect(makeMicroStream(5, 20).tokens).not.toEqual(makeMicroStream(6, 20).tokens);
  });
});

describe("weights.json (trained by scripts/learn/train-micro.mts)", () => {
  it("has the configuration and the parameter count the lessons state", () => {
    expect(weights.config).toEqual(cfg);
    expect(meta.paramCount).toBe(22048);
    expect(paramList(params).reduce((s, e) => s + e.array.length, 0)).toBe(microParamCount(cfg));
    expect(weights.vocab).toEqual([...MICRO_VOCAB]);
  });

  it("reproduces the held-out loss that the trainer recorded, within 1e-3", () => {
    const held = makeMicroStream(MICRO_CORPORA.held.seed, MICRO_CORPORA.held.sentences);
    const ws = microWindows(held.tokens, cfg.ctx + 1);
    let s = 0;
    for (const w of ws) s += loss(cfg, params, w.slice(0, cfg.ctx), w.slice(1, cfg.ctx + 1));
    expect(Math.abs(s / ws.length - meta.heldOutLoss)).toBeLessThan(1e-3);
  });

  it("copies a ledger list it has just read (the claim the lessons make, measured here)", () => {
    const ids = MICRO_VOCAB.map((w, i) => [w, i] as const);
    const idOf = new Map(ids);
    let ok = 0;
    let n = 0;
    let seed = 99;
    const r = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 40; i++) {
      const words = microSentence(r, "ledger");
      const toks = words.map((w) => idOf.get(w)!);
      const pos = ledgerPositions(words);
      ok += accuracyAt(cfg, params, toks, pos.copy) * pos.copy.length;
      n += pos.copy.length;
    }
    expect(ok / n).toBeGreaterThan(0.95);
    expect(meta.ledgerCopyAccuracy).toBeGreaterThan(0.95);
  });

  it("has a copy head: the highest induction score is far above the others' typical score, and ablating it hurts copying", () => {
    const { layer, head, induction } = meta.copyHead;
    expect(induction).toBeGreaterThan(0.5);
    const others = meta.heads.filter((h) => !(h.layer === layer && h.head === head)).map((h) => h.induction);
    expect(induction).toBeGreaterThanOrEqual(Math.max(...others));
    const ab = meta.ablation.find((a) => a.layer === layer && a.head === head)!;
    expect(ab.copyAccuracy).toBeLessThan(meta.ledgerCopyAccuracy - 0.2);
    expect(layer).toBe(cfg.layers - 1);
  });

  it("the recorded head scores match a fresh measurement", () => {
    const idOf = new Map(MICRO_VOCAB.map((w, i) => [w, i]));
    let seed = 13 * 7919;
    const r = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const seqs = Array.from({ length: 300 }, () => microSentence(r, "ledger").map((w) => idOf.get(w)!));
    const scores = headScores(cfg, params, seqs);
    for (const m of meta.heads) {
      const s = scores.find((x) => x.layer === m.layer && x.head === m.head)!;
      expect(s.induction).toBeCloseTo(m.induction, 3);
      expect(s.previousToken).toBeCloseTo(m.previousToken, 3);
    }
  });

  it("predicts the plain grammar: after 'ana reads the' an object that goes with 'reads'", () => {
    const logits = nextLogits(cfg, params, microEncode("ana reads the"));
    const p = softmaxRow(logits);
    const mass = ["book", "letter"].reduce((s, w) => s + p[MICRO_VOCAB.indexOf(w)], 0);
    expect(mass).toBeGreaterThan(0.9);
  });

  it("a forward pass keeps its attention rows summing to 1", () => {
    const tr = forward(cfg, params, microEncode("ledger : iron tin gold ; iron tin"));
    for (let l = 0; l < cfg.layers; l++)
      for (let h = 0; h < cfg.heads; h++)
        for (let t = 0; t < tr.T; t++) {
          let s = 0;
          for (let k = 0; k < tr.T; k++) s += tr.layers[l].att[(h * tr.T + t) * tr.T + k];
          expect(s).toBeCloseTo(1, 10);
        }
  });
});

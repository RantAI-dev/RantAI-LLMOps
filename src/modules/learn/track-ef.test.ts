import { describe, expect, it } from "vitest";

import { PARAMS } from "@/modules/learn/figures/micro/model";
import { weightsFromRow } from "@/modules/learn/figures/e1-quant";
import { MICRO_CONFIG, forward, nextLogits } from "@/modules/learn/lib/micro";
import { microEncode } from "@/modules/learn/lib/corpus";
import { calibrationBins, contrastDirection, heldOutPredictions, logitLens, STEER_PROMPT, STEER_SETS, steerProbs, streamAt } from "@/modules/learn/lib/interp";
import { MOE, loadSpread, route, simulateMoe } from "@/modules/learn/lib/moe";
import { bitsPerWeight, modelGB, quantBlock, quantSweep } from "@/modules/learn/lib/quant";
import { KV_MODELS, attainable, decodeBound, decodeIntensity, kvPerToken, ridgePoint, scoreMatrixMB, serveGain, serveTotal, tiledMB } from "@/modules/learn/lib/serving";
import { SPEC_PROMPTS, draftDist, greedyContinue, specPass, specRuns, speculateGreedy } from "@/modules/learn/lib/speculative";
import { makeRng } from "@/modules/learn/lib/rng";

describe("block quantisation (lesson E1)", () => {
  it("is off by at most half a step in every block, and exact when the block has one value", () => {
    const row = weightsFromRow(7);
    const q = quantBlock(row, 4, 32);
    for (const b of q.blocks) for (let i = 0; i < b.ints.length; i++) expect(Math.abs(row[b.at + i] - q.out[b.at + i])).toBeLessThanOrEqual(b.step / 2 + 1e-6);
    const flat = quantBlock(new Float32Array(32).fill(0.3), 4, 32);
    expect(flat.rmse).toBeLessThan(1e-6);
  });
  it("counts the block header: 4 bits in blocks of 32 is 5 bits per weight", () => {
    expect(bitsPerWeight(4, 32)).toBe(5);
    expect(quantBlock(weightsFromRow(0), 4, 32).bpw).toBe(5);
    expect(bitsPerWeight(8, 128)).toBe(8.25);
  });
  it("error shrinks as bits grow, and as blocks shrink (probe S2: 4 bits is 7.5 % of the weights' size at block 32)", () => {
    const row = weightsFromRow(7);
    const errs = quantSweep(row, 32).map((r) => r.relative);
    for (let i = 1; i < errs.length; i++) expect(errs[i]).toBeLessThan(errs[i - 1]);
    expect(errs[2]).toBeCloseTo(0.0753, 3);
    expect(quantBlock(row, 4, 8).relative).toBeLessThan(quantBlock(row, 4, 128).relative);
  });
  it("sizes a model in GB", () => {
    expect(modelGB(7e9, 16)).toBe(14);
    expect(modelGB(7e9, 4.5)).toBeCloseTo(3.9375, 6);
  });
});

describe("the KV cache (lesson E2)", () => {
  it("is 2 x layers x kv heads x head width x bytes per token: Qwen3 4B is 144 KiB, and 4 x more with 32 kv heads", () => {
    const m = KV_MODELS.find((x) => x.id === "4b")!;
    expect(kvPerToken(m, 2) / 1024).toBe(144);
    expect(kvPerToken(m, 1)).toBe(kvPerToken(m, 2) / 2);
    expect((kvPerToken({ ...m, kvHeads: 32 }, 2) * 32768) / 1e9).toBeCloseTo(19.327, 2);
    expect((kvPerToken(m, 2) * 8192) / 1e9).toBeCloseTo(1.208, 3);
  });
  it("lists the course's own model with its real shape", () => {
    const own = KV_MODELS[0];
    expect([own.layers, own.kvHeads, own.headDim, own.params]).toEqual([2, 4, 8, 22048]);
  });
});

describe("mixture of experts (lesson E3)", () => {
  it("routes to the top k, with weights that add to one", () => {
    const r = route([0.1, 2, -1, 1.5], 2);
    expect(r.chosen.map((c) => c.expert)).toEqual([1, 3]);
    expect(r.chosen.reduce((a, c) => a + c.w, 0)).toBeCloseTo(1, 10);
  });
  it("counts hits, loads and evictions consistently, and a full budget never loads (probe S2)", () => {
    const st = simulateMoe(2, 3, true);
    const last = st[MOE.tokens - 1];
    expect(last.hits + last.loads).toBe(2 * MOE.tokens);
    expect(last.evictions).toBe(last.loads); // the cache starts full, so every load evicts one
    expect([last.hits, last.loads]).toEqual([19, 25]);
    const all = simulateMoe(2, 8, true)[MOE.tokens - 1];
    expect([all.loads, all.evictions]).toEqual([0, 0]);
  });
  it("balancing narrows the spread at one expert per token, where without it an expert gets no work", () => {
    const on = simulateMoe(1, 3, true)[MOE.tokens - 1].load;
    const off = simulateMoe(1, 3, false)[MOE.tokens - 1].load;
    expect(Math.min(...off)).toBe(0);
    expect(loadSpread(on)).toBeCloseTo(2, 5);
    expect(loadSpread(off)).toBeGreaterThan(1e6);
  });
});

describe("speculative decoding (lesson E4)", () => {
  it("the trigram drafter is a distribution, and knows that a finished sentence is followed by a name or a ledger", () => {
    const d = draftDist(microEncode("ana reads the book ."));
    expect(d.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(d[microEncode("ledger")[0]]).toBeGreaterThan(0.3);
  });
  it("greedy speculative decoding writes exactly what plain greedy decoding writes, in fewer target passes", () => {
    for (const k of [1, 4, 8]) {
      for (const pr of SPEC_PROMPTS) {
        const ids = microEncode(pr);
        const spec = speculateGreedy(PARAMS, ids, 24, k, 9);
        expect(spec.words).toEqual(greedyContinue(PARAMS, ids, 24));
        expect(spec.passes).toBeLessThan(24);
      }
    }
  }, 30000);
  it("a pass commits between 1 and k + 1 tokens, and the first one the target corrects is its own top choice (probe S2: 1.71 per pass at k 4, run 5)", () => {
    const r = makeRng(3);
    for (let i = 0; i < 20; i++) {
      const p = specPass(PARAMS, microEncode(SPEC_PROMPTS[i % 3]), 4, i % 2 ? "sampled" : "greedy", r.next);
      expect(p.committed.length).toBeGreaterThanOrEqual(1);
      expect(p.committed.length).toBeLessThanOrEqual(5);
      expect(p.committed.length).toBe(p.accepted + 1);
    }
    expect(specRuns(PARAMS, 4, "greedy", 5).perPass).toBeCloseTo(1.71, 2);
    expect(specRuns(PARAMS, 4, "sampled", 5).perPass).toBeGreaterThan(specRuns(PARAMS, 4, "greedy", 5).perPass);
    // the correction after a rejected guess is the target's top choice
    const bad = specPass(PARAMS, microEncode(SPEC_PROMPTS[0]), 8, "greedy", makeRng(1).next);
    const rejected = bad.marks.find((m) => !m.ok);
    if (rejected) {
      const idx = bad.accepted;
      const ctx = [...microEncode(SPEC_PROMPTS[0]), ...bad.committed.slice(0, idx)];
      const logits = nextLogits(MICRO_CONFIG, PARAMS, ctx);
      expect(bad.committed[idx]).toBe(logits.indexOf(Math.max(...logits)));
    }
  }, 30000);
});

describe("serving several people (lesson E5)", () => {
  it("one conversation gains nothing from batching; more conversations gain more", () => {
    expect(serveGain(1, true, true)).toBeCloseTo(1, 10);
    expect(serveGain(1, true, false)).toBeCloseTo(1, 10);
    expect(serveGain(8, true, true)).toBeGreaterThan(serveGain(5, true, true));
    expect(serveGain(5, true, true)).toBeGreaterThan(serveGain(5, true, false));
    expect(serveGain(5, true, true)).toBeCloseTo(3.89, 2); // probe S2
    expect(serveTotal(8, true, true)).toBeLessThan(serveTotal(8, false, false));
  });
});

describe("the roofline (lesson E6)", () => {
  it("has its ridge at peak / bandwidth, a slope below it and a ceiling above it", () => {
    expect(ridgePoint(460.8, 38.4)).toBeCloseTo(12, 10);
    expect(attainable(460.8, 38.4, 4)).toBeCloseTo(153.6, 10);
    expect(attainable(460.8, 38.4, 12)).toBeCloseTo(460.8, 10);
    expect(attainable(460.8, 38.4, 100)).toBe(460.8);
  });
  it("puts single-stream decode at 4 FLOP/byte at 4 bits and 1 at 16 bits, and moves it right with the batch", () => {
    expect(decodeIntensity(1, 0.5)).toBe(4);
    expect(decodeIntensity(1, 2)).toBe(1);
    expect(decodeIntensity(4, 0.5)).toBe(16);
    expect(decodeBound(38.4, 4e9, 4.5)).toBeCloseTo(17.07, 2);
  });
});

describe("tiled attention (lesson E7)", () => {
  it("holds N x N x 4 bytes when written out and one tile plus 8 bytes a row when tiled", () => {
    expect(scoreMatrixMB(8000)).toBe(256);
    expect(tiledMB(8000, 128)).toBeCloseTo((128 * 128 * 4 + 8000 * 8) / 1e6, 10);
    expect(tiledMB(64, 128)).toBeCloseTo((64 * 64 * 4 + 64 * 8) / 1e6, 10);
    expect(scoreMatrixMB(65536) / tiledMB(65536, 128)).toBeGreaterThan(1e4);
  });
});

describe("the residual-stream hook and the logit lens (lessons F2, F3)", () => {
  it("a hook that does nothing changes nothing; one that adds a vector changes the logits", () => {
    const ids = microEncode("ana reads the book .");
    const plain = forward(MICRO_CONFIG, PARAMS, ids);
    const same = forward(MICRO_CONFIG, PARAMS, ids, { hook: () => {} });
    expect(Array.from(same.logits)).toEqual(Array.from(plain.logits));
    const moved = forward(MICRO_CONFIG, PARAMS, ids, { hook: (s, x, T) => { if (s === 1) x[(T - 1) * 32] += 5; } });
    expect(moved.logits[(ids.length - 1) * 44]).not.toBe(plain.logits[(ids.length - 1) * 44]);
    // stage 0 edits do not touch the trace's own embeddings, stage numbering follows the layers
    expect(streamAt(plain, 0)).toBe(plain.x0);
    expect(streamAt(plain, 2)).toBe(plain.layers[1].x2);
  });
  it("the lens at the embedding returns the word itself, and at the last stage the model's own prediction (probe S2)", () => {
    const text = "ledger : iron tin gold ; iron tin gold";
    const ids = microEncode(text);
    const lens = logitLens(PARAMS, ids, 3);
    expect(lens).toHaveLength(3);
    ids.forEach((id, t) => expect(lens[0][t][0].id).toBe(id));
    const tr = forward(MICRO_CONFIG, PARAMS, ids);
    ids.forEach((_, t) => {
      const row = Array.from(tr.logits.slice(t * 44, (t + 1) * 44));
      expect(lens[2][t][0].id).toBe(row.indexOf(Math.max(...row)));
    });
    // after the semicolon the model copies the ledger: the word after ";" is "iron"
    expect(lens[2][5][0].id).toBe(microEncode("iron")[0]);
  });
});

describe("steering (lesson F3)", () => {
  const ids = microEncode(STEER_PROMPT);
  const dirOf = (d: "map" | "verb", s: number) => contrastDirection(PARAMS, STEER_SETS[d].plus, STEER_SETS[d].minus, s);
  const top = (p: ArrayLike<number>) => Array.from(p).indexOf(Math.max(...Array.from(p)));
  it("the map direction at block 2 turns the answer from lamp into map at strength 1 (probe S2), and is zero at the embeddings", () => {
    const v = dirOf("map", 1);
    expect(top(steerProbs(PARAMS, ids, v, 1, 0))).toBe(microEncode("lamp")[0]);
    const p = steerProbs(PARAMS, ids, v, 1, 1);
    expect(top(p)).toBe(microEncode("map")[0]);
    expect(p[microEncode("map")[0]]).toBeGreaterThan(0.6);
    expect(dirOf("map", 0).every((x) => x === 0)).toBe(true);
    expect(top(steerProbs(PARAMS, ids, dirOf("map", 0), 0, 2))).toBe(microEncode("lamp")[0]);
  });
  it("strength zero changes nothing, and probabilities stay a distribution", () => {
    const v = dirOf("verb", 1);
    const a = steerProbs(PARAMS, ids, v, 1, 0);
    expect(Array.from(a)).toEqual(Array.from(steerProbs(PARAMS, ids, new Float64Array(32), 1, 1.5)));
    expect(Array.from(a).reduce((x, y) => x + y, 0)).toBeCloseTo(1, 10);
    expect(top(steerProbs(PARAMS, ids, v, 1, 0.5))).not.toBe(top(a));
  });
});

describe("calibration (lesson F4)", () => {
  it("counts every held-out prediction, and the model's confidence is reasonably honest (probe S2: ECE 2.2 points at 10 bins)", () => {
    const preds = heldOutPredictions(PARAMS);
    expect(preds).toHaveLength(3360);
    const cal = calibrationBins(preds, 10);
    expect(cal.rows.reduce((a, r) => a + r.n, 0)).toBe(3360);
    expect(cal.ece).toBeCloseTo(0.0216, 3);
    const topBin = cal.rows[9];
    expect(topBin.accuracy).toBeGreaterThan(0.99);
    // moving the bins moves the error a little but never the number of predictions
    expect(calibrationBins(preds, 5).total).toBe(3360);
  });
});

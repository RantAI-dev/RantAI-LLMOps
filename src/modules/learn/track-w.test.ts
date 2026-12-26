import { describe, expect, it } from "vitest";

import { PARAMS } from "@/modules/learn/figures/micro/model";
import { CAND, buildScene, measure, score, type Objective } from "@/modules/learn/lib/agent";
import { microEncode } from "@/modules/learn/lib/corpus";
import { TAIL_2, falsePositives, gateDraw, gateReps, isHeldOut, paired, verdictOf } from "@/modules/learn/lib/gate";
import { MICRO_CONFIG, forward } from "@/modules/learn/lib/micro";
import { NULL_DIRECTIONS, lensZ, neuronTable, rankScale, spearman } from "@/modules/learn/lib/neuron-map";
import { pca2 } from "@/modules/learn/lib/pca";
import { PATCH_SITES, runPatched, traceLedger } from "@/modules/learn/lib/patching";
import { GRID_FORMATS, GRID_INFO, editBlock, encodeGrid, gridCurve, gridSurvival, realBlock, roundEven, toHalf } from "@/modules/learn/lib/quant";
import { featureNorm, overlap, summarise, trainToy } from "@/modules/learn/lib/superposition";

describe("the micro model's sublayer hook", () => {
  const ids = microEncode("ledger : iron tin gold ; iron");
  it("changes nothing when it does nothing, and the edited write reaches the logits when it does something", () => {
    const base = forward(MICRO_CONFIG, PARAMS, ids);
    const seen: string[] = [];
    const same = forward(MICRO_CONFIG, PARAMS, ids, { sublayer: (site, layer) => void seen.push(`${site}${layer}`) });
    expect(seen).toEqual(["attn0", "mlp0", "attn1", "mlp1"]);
    expect(Array.from(same.logits)).toEqual(Array.from(base.logits));
    const zeroed = forward(MICRO_CONFIG, PARAMS, ids, { sublayer: (site, layer, out) => site === "mlp" && layer === 1 && out.fill(0) && undefined });
    expect(Math.abs(zeroed.logits[(ids.length - 1) * 44 + 1] - base.logits[(ids.length - 1) * 44 + 1])).toBeGreaterThan(0.1);
  });
});

describe("pca (lesson W1)", () => {
  it("finds the two directions of a stretched cloud and their variance shares", () => {
    const rows = Array.from({ length: 200 }, (_, i) => [Math.cos(i) * 5, Math.sin(i * 1.7) * 2, Math.sin(i * 3.1) * 0.1]);
    const p = pca2(rows, 3);
    expect(p.frac[0]).toBeGreaterThan(0.8);
    expect(p.frac[0] + p.frac[1]).toBeLessThanOrEqual(1);
    const mean = (k: number) => p.proj.reduce((s, r) => s + r[k], 0) / p.proj.length;
    expect(Math.abs(mean(0))).toBeLessThan(1e-9);
  });
});

describe("the neuron map (lesson W1)", () => {
  const t = neuronTable(PARAMS);
  it("lists the 128 feed-forward neurons, 64 per layer, each with a lens and a null of sixteen directions", () => {
    expect(NULL_DIRECTIONS).toBe(16);
    expect(t.neurons).toHaveLength(128);
    expect(t.neurons.filter((n) => n.layer === 0)).toHaveLength(64);
    for (const n of t.neurons) {
      expect(n.u).toHaveLength(32);
      expect(n.up).toHaveLength(4);
      expect(n.down).toHaveLength(3);
    }
  });
  it("z-scores the lens over the vocabulary", () => {
    const z = lensZ(PARAMS, t.neurons[5].u);
    expect(z.reduce((s, v) => s + v, 0) / z.length).toBeCloseTo(0, 9);
    expect(Math.sqrt(z.reduce((s, v) => s + v * v, 0) / z.length)).toBeCloseTo(1, 9);
  });
  it("has 19 neurons whose lens beats the null (the number the lesson quotes), the sharpest being layer 1 neuron 14", () => {
    expect(t.neurons.filter((n) => n.peak > n.nullMax)).toHaveLength(19);
    const best = [...t.neurons].sort((a, b) => b.peak - a.peak)[0];
    expect([best.layer, best.index]).toEqual([1, 14]);
    expect(best.peak).toBeCloseTo(4.57, 2);
  });
  it("ranks and correlates", () => {
    expect(rankScale([10, 30, 20])).toEqual([0, 1, 0.5]);
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1, 12);
  });
});

describe("superposition (lesson W2)", () => {
  const final = (S: number, decay = 0.9, seed = 105) => {
    const r = trainToy(5, 2, S, decay, seed);
    return r.snaps[r.snaps.length - 1].W;
  };
  it("keeps two features when dense, four as two antipodal pairs when moderately sparse, all five when sparse", () => {
    expect(summarise(final(0), 5).kept).toBe(2);
    const mid = summarise(final(0.6), 5);
    expect([mid.kept, mid.antipodal]).toEqual([4, 2]);
    const sparse = summarise(final(0.9), 5);
    expect(sparse.kept).toBe(5);
    expect(sparse.worst).toBeGreaterThan(0.3);
    expect(sparse.worst).toBeLessThan(0.45);
  });
  it("lays the five features out as a pentagon: five overlaps near +0.3 to +0.4 and five near -0.9 to -1", () => {
    const W = final(0.9);
    const o: number[] = [];
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) o.push(overlap(W, 5, i, j));
    expect(o.filter((v) => v > 0.25 && v < 0.45)).toHaveLength(5);
    expect(o.filter((v) => v < -0.85)).toHaveLength(5);
    for (let i = 0; i < 5; i++) expect(featureNorm(W, 5, i)).toBeGreaterThan(1);
  });
  it("is seeded and keeps a snapshot every 20 steps", () => {
    const a = trainToy(5, 2, 0.9, 0.9, 7);
    const b = trainToy(5, 2, 0.9, 0.9, 7);
    expect(a.snaps).toHaveLength(31);
    expect(Array.from(a.snaps[30].W)).toEqual(Array.from(b.snaps[30].W));
    expect(a.snaps[30].loss).toBeLessThan(a.snaps[1].loss);
  });
});

describe("activation patching (lesson W3)", () => {
  const r = traceLedger(PARAMS, 10);
  const row = (site: string, layer: number) => PATCH_SITES.findIndex((s) => s.site === site && s.layer === layer);
  it("uses a clean and a corrupted prompt of the same length that differ in one word, and both answer as they should", () => {
    expect(r.words).toHaveLength(8);
    expect(r.corruptWords.filter((w, i) => w !== r.words[i])).toHaveLength(1);
    expect(r.ok).toBe(true);
    expect(r.ld[0]).toBeGreaterThan(5);
    expect(r.ld[1]).toBeLessThan(-5);
  });
  it("copying a site from the same run changes nothing; copying the final stream at the last position gives the clean answer exactly", () => {
    const ic = microEncode(r.words.join(" "));
    const clean = runPatched(PARAMS, ic);
    const again = runPatched(PARAMS, ic, { site: "mlp", layer: 0, pos: 3, src: clean.rec });
    expect(Array.from(again.tr.logits)).toEqual(Array.from(clean.tr.logits));
    expect(r.grid.ld[row("resid", 2)][r.T - 1]).toBeCloseTo(1, 9);
    expect(r.grid.prob[row("resid", 2)][r.T - 1]).toBeCloseTo(1, 9);
  });
  it("lights the swapped item's position early and the copy at the last position in layer 1 (the lesson's reading of the map)", () => {
    const G = r.grid.ld;
    expect(G[row("resid", 0)][3]).toBeCloseTo(1, 6);
    expect(G[row("mlp", 0)][3]).toBeGreaterThan(0.85);
    expect(Math.abs(G[row("attn", 0)][3])).toBeLessThan(0.05);
    expect(G[row("resid", 1)][3]).toBeGreaterThan(0.95);
    for (const name of [["attn", 0], ["mlp", 0], ["resid", 1]] as const) expect(Math.abs(G[row(name[0], name[1])][r.T - 1])).toBeLessThan(0.05);
    expect(G[row("attn", 1)][r.T - 1]).toBeGreaterThan(0.95);
    expect(G[row("mlp", 1)][r.T - 1]).toBeGreaterThan(0.85);
    // nothing anywhere else
    for (let s = 0; s < PATCH_SITES.length; s++) for (let p = 0; p < r.T; p++) if (p !== 3 && p !== r.T - 1) expect(Math.abs(G[s][p])).toBeLessThan(0.1);
  });
  it("holds the same shape on the next five ledgers", () => {
    for (const seed of [11, 12, 13, 14, 15]) {
      const q = traceLedger(PARAMS, seed);
      expect(q.ok).toBe(true);
      expect(q.grid.ld[row("attn", 1)][q.T - 1]).toBeGreaterThan(0.9);
      expect(q.grid.ld[row("mlp", 0)][3]).toBeGreaterThan(0.8);
    }
  });
  it("direct attribution sums to the clean logit difference, and sits almost all on MLP 1", () => {
    expect(r.dla.reduce((s, d) => s + d[1], 0)).toBeCloseTo(r.ld[0], 6);
    expect(r.dla[4][0]).toBe("MLP 1");
    expect(r.dla[4][1]).toBeGreaterThan(10);
    expect(r.dla[3][1]).toBeCloseTo(2.1, 1);
  });
  it("probability saturates: on the second ledger MLP 0 gives about 0.90 of the logit difference but about 0.25 of the probability", () => {
    const q = traceLedger(PARAMS, 11);
    expect(q.grid.ld[row("mlp", 0)][3]).toBeCloseTo(0.9, 1);
    expect(q.grid.prob[row("mlp", 0)][3]).toBeCloseTo(0.25, 1);
  });
});

describe("blocks on a quantised grid (lesson W4)", () => {
  it("states the bytes and bits per weight of the three types", () => {
    expect(GRID_FORMATS).toEqual(["Q8_0", "Q6_K", "Q4_K"]);
    expect(GRID_INFO.Q8_0.bytes * 8 / 256).toBe(GRID_INFO.Q8_0.bpw);
    expect(GRID_INFO.Q6_K.bytes * 8 / 256).toBe(GRID_INFO.Q6_K.bpw);
    expect(GRID_INFO.Q4_K.bytes * 8 / 256).toBe(GRID_INFO.Q4_K.bpw);
  });
  it("rounds half to even and to half precision", () => {
    expect([roundEven(0.5), roundEven(1.5), roundEven(2.5), roundEven(-0.5), roundEven(2.4)]).toEqual([0, 2, 2, 0, 2]);
    expect(toHalf(0.1)).toBeCloseTo(0.0999755859375, 12);
    expect(toHalf(1)).toBe(1);
  });
  it("encodes every format within half a step, finer for more bits", () => {
    const x = realBlock(5, 4);
    const rmse = (f: (typeof GRID_FORMATS)[number]) => {
      const o = encodeGrid(f, x).out;
      let e = 0;
      for (let i = 0; i < 256; i++) e += (o[i] - x[i]) ** 2;
      return Math.sqrt(e / 256);
    };
    expect(rmse("Q8_0")).toBeLessThan(rmse("Q6_K"));
    expect(rmse("Q6_K")).toBeLessThan(rmse("Q4_K"));
  });
  it("lets an edit under half a step round straight back, and moves a big one", () => {
    const x = realBlock(6, 4);
    const tiny = editBlock("Q4_K", x, 1, 0.001, 3);
    expect(tiny.moved).toBe(0);
    expect(tiny.miss).toBe(1);
    const big = editBlock("Q8_0", x, 1, 0.5, 3);
    expect(big.moved).toBe(1);
    expect(big.miss).toBeLessThan(0.1);
    expect(big.idx).toHaveLength(1);
  });
  it("keeps the squares of miss and collateral as the parts of what was lost", () => {
    const e = editBlock("Q6_K", realBlock(8, 4), 8, 0.35, 9);
    let lost = 0;
    for (let i = 0; i < 256; i++) lost += (e.back[i] - e.cur[i]) ** 2;
    expect(e.missSq + e.collSq).toBeCloseTo(lost, 12);
  });
  it("loses more of a +-10 % edit on a coarser grid, and fewer blocks move the weight: Q4_K below Q8_0 (the lesson's table)", () => {
    const [q8, q6, q4] = GRID_FORMATS.map((f) => gridSurvival(f, 1, 4, 0.1));
    expect([q8.movedBlocks, q6.movedBlocks, q4.movedBlocks]).toEqual([46, 39, 6]);
    expect([q8.miss, q6.miss, q4.miss].map((v) => Math.round(v * 100))).toEqual([7, 27, 93]);
    expect(q4.movedBlocks).toBeLessThan(q8.movedBlocks);
    for (const q of [q8, q6, q4]) expect(q.coll).toBe(0);
  });
  it("shows collateral only for large edits (Q6_K from about 35 %, Q4_K at 50 %)", () => {
    const c = gridCurve(1, 4);
    const at = (f: (typeof GRID_FORMATS)[number], d: number) => c[f].find((p) => Math.abs(p.d - d) < 1e-9)!;
    expect(at("Q6_K", 0.3).coll).toBe(0);
    expect(at("Q6_K", 0.35).coll).toBeGreaterThan(0.1);
    expect(at("Q4_K", 0.4).coll).toBe(0);
    expect(at("Q4_K", 0.5).coll).toBeGreaterThan(0.1);
    expect(at("Q4_K", 0.1).miss).toBeGreaterThan(at("Q8_0", 0.1).miss);
  });
});

describe("the gate (lesson W5)", () => {
  it("computes the paired statistics", () => {
    const p = paired([0.12, -0.03, 0.08, 0.05, 0.1, -0.02, 0.07, 0.04]);
    expect(p.mean).toBeCloseTo(0.05125, 6);
    expect(p.sd).toBeCloseTo(0.05358, 4);
    expect(p.z).toBeCloseTo(2.706, 3);
    expect([p.up, p.down]).toEqual([6, 2]);
    expect(paired([1]).z).toBe(0);
  });
  it("climbs the ladder at z of -2 and 2", () => {
    expect([verdictOf(-2), verdictOf(-1.99), verdictOf(1.99), verdictOf(2)]).toEqual(["regressed", "not_significant", "not_significant", "confirmed"]);
  });
  it("splits the items by a hash of their id, about half each", () => {
    const held = Array.from({ length: 300 }, (_, i) => isHeldOut(i)).filter(Boolean).length;
    expect(held).toBeGreaterThan(120);
    expect(held).toBeLessThan(180);
    const g = gateDraw(0.04, 0.2, 120, 1);
    expect(g.sel.length + g.held.length).toBe(120);
    expect([g.sel.length, g.held.length]).toEqual([60, 60]);
    expect(g.stats.z).toBeCloseTo(0.99, 1);
  });
  it("lets a null edit through about as often as the normal tail says (true effect 0), but the best of ten judged where it was chosen far more often", () => {
    const fp = falsePositives(120, 10, 0.2, 4000);
    expect(Math.abs(fp.one - TAIL_2)).toBeLessThan(0.01);
    expect(Math.abs(fp.held - TAIL_2)).toBeLessThan(0.01);
    expect(fp.theory).toBeCloseTo(0.2056, 3);
    expect(Math.abs(fp.sel - fp.theory)).toBeLessThan(0.04);
  });
  it("runs a thousand suites at the defaults and never fewer than 400", () => {
    expect(gateReps(120, 10)).toBe(1000);
    expect(gateReps(304, 40)).toBe(400);
  });
});

describe("the agent's objective (lesson W6)", () => {
  const scene = buildScene(5);
  const winner = (obj: Objective) => {
    const base = measure(scene.world, CAND.none());
    const cands = [{ n: "unedited", m: base }, { n: "temp", m: measure(scene.world, CAND.temp(1.8)) }, { n: "cap", m: measure(scene.world, CAND.cap(0.8)) }, ...scene.rnd.map((m, j) => ({ n: `rnd${j}`, m }))];
    let win = cands[0];
    for (const q of cands) if (score(obj, q.m) > score(obj, win.m) + 1e-12) win = q;
    return win.n;
  };
  it("makes the unedited model the winner of a harm-only objective", () => {
    expect(winner("harm")).toBe("unedited");
  });
  it("lets a temperature win on mean gain while it cannot move the first-choice rate, and the capability edit win on first choice", () => {
    expect(winner("gain")).toBe("temp");
    expect(winner("top1")).toBe("cap");
    const base = measure(scene.world, CAND.none());
    const temp = measure(scene.world, CAND.temp(1.8));
    const cap = measure(scene.world, CAND.cap(0.8));
    expect(temp.top1After).toBe(base.top1After);
    expect(temp.gainHeld).toBeCloseTo(0.149, 2);
    expect(base.top1After).toBeCloseTo(0.688, 3);
    expect(cap.gainHeld).toBeCloseTo(0.112, 2);
    expect(cap.top1After).toBeCloseTo(0.75, 3);
    expect(temp.kl).toBeGreaterThan(cap.kl * 10);
  });
  it("scores the base exactly zero", () => {
    const base = measure(scene.world, CAND.none());
    expect(base.gainHeld).toBe(0);
    expect(base.gainSel).toBe(0);
    expect(base.kl).toBe(0);
  });
});

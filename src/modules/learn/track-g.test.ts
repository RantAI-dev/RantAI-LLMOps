import { describe, expect, it } from "vitest";

import modelsJson from "@/modules/learn/figures/data/models.json";
import {
  FAMILY,
  LICENCE,
  LINEAGE,
  MODES,
  ROUTERS,
  ROUTER_BASE,
  STACKS,
  acceptedPrefix,
  activeFraction,
  attentionLayers,
  bitsPerWeight,
  cacheGiB,
  effectiveB,
  expectedTokens,
  kvKiBPerToken,
  loopWalk,
  parseCatalog,
  placeModels,
  routeTopK,
  slidingKeep,
  sparseRows,
  stackCacheGiB,
  type Model,
} from "@/modules/learn/lib/catalog";
import { TernarySession, absmeanTernary, ternarise, ternaryShare } from "@/modules/learn/lib/ternary";
import { Net } from "@/modules/learn/lib/nn";

const cat = parseCatalog(modelsJson);
const by = (id: string) => cat.models.find((m) => m.id === id)!;

describe("the catalogue snapshot", () => {
  it("has 33 models in 22 architectures, unique ids, no test fixture, and only known families and licence classes", () => {
    expect(cat.models).toHaveLength(33);
    expect(new Set(cat.models.map((m) => m.id)).size).toBe(33);
    expect(new Set(cat.models.map((m) => m.arch)).size).toBe(22);
    expect(cat.models.some((m) => /fixture/.test(m.id) || (m.family as string) === "fixture")).toBe(false);
    for (const m of cat.models) {
      expect(Object.keys(FAMILY), m.id).toContain(m.family);
      expect(Object.keys(LICENCE), m.id).toContain(m.licence_class);
      expect(["card", "catalogue", "derived"], m.id).toContain(m.source);
      expect(m.params_b, m.id).toBeGreaterThan(0);
      if (m.active_b != null) expect(m.active_b, m.id).toBeLessThanOrEqual(m.params_b);
    }
  });
  it("names no product of the original, and says what was checked", () => {
    expect(JSON.stringify(cat)).not.toMatch(/Smiley|this machine|mistral\.rs|Colibri/);
    for (const id of ["kimi-k3", "deepseek-v4.1-flash", "gemma-sea-lion-v4.5-e2b-it", "kolibri-1", "inkling-2-mini"]) expect(by(id).verified, id).toBeTruthy();
    for (const m of cat.models.filter((x) => x.unverified)) expect(m.unverified!.length, m.id).toBeGreaterThan(0);
  });
  it("puts every dense model on the diagonal except Gemma E2B (per-layer embeddings), and DeepSeek-V4.1-Flash at 16 B active", () => {
    const off = cat.models.filter((m) => m.family === "dense" && m.active_b !== m.params_b).map((m) => m.id);
    expect(off).toEqual(["gemma-sea-lion-v4.5-e2b-it"]);
    expect(by("deepseek-v4.1-flash").active_b).toBe(16);
  });
  it("handles a model whose active count is not stated: it is left out of the plot, never placed on the dense line", () => {
    const row = { ...by("deepseek-v4.1-flash"), active_b: null } as Model;
    const { placed, unplaced } = placeModels([row, by("qwen3-4b")], false);
    expect(placed.map((m) => m.id)).toEqual(["qwen3-4b"]);
    expect(unplaced.map((m) => m.id)).toEqual(["deepseek-v4.1-flash"]);
    expect(activeFraction(row)).toBeNull();
    expect(placeModels(cat.models, true).placed.every((m) => m.params_b <= 100)).toBe(true);
  });
  it("reads the numbers the exercises quote (g1, g3, g10, g11)", () => {
    expect(100 * activeFraction(by("kimi-k3"))!).toBeCloseTo(3.741, 3);
    expect(bitsPerWeight(by("qwen3-coder-30b-a3b-instruct"))).toBeCloseTo(4.867, 3);
    expect(sparseRows(cat.models)).toHaveLength(10);
    expect(cat.models.filter((m) => m.licence_class !== "open")).toHaveLength(11);
    expect(by("nemotron-3-ultra-550b").experts).toMatchObject({ routed: 512, topk: 22, latent: 2048 });
  });
});

describe("the cache (g4) and the stacks (g5)", () => {
  it("derives Qwen3 4B's cache by hand: 2 x 36 x 8 x 128 x 2 bytes = 144 KiB, 4.5 GiB at 32,768 tokens", () => {
    const k = kvKiBPerToken(by("qwen3-4b"))!;
    expect(k.kb).toBe(144);
    expect(cacheGiB(k.kb, 32768)).toBeCloseTo(4.5, 6);
    expect(kvKiBPerToken(by("qwen3-1.7b"))!.kb).toBe(112);
    expect(kvKiBPerToken(by("deepseek-v4.1-flash"))!.kb).toBe(40);
    expect(kvKiBPerToken(by("qwen2.5-coder-1.5b-instruct"))!.how).toMatch(/stated/);
    expect(kvKiBPerToken(by("kolibri-1"))).toBeNull();
  });
  it("keeps 20.3125 % of the cache with 4 sliding layers (window 512) to every full one at 131,072 tokens", () => {
    expect(100 * slidingKeep(50, 4, 512, 131072)).toBeCloseTo(20.3125, 4);
  });
  it("counts attention layers: 36, 8, 10 and 4, and the cache follows them", () => {
    expect(STACKS.map(attentionLayers)).toEqual([36, 8, 10, 4]);
    expect(stackCacheGiB(STACKS[0], 65536)).toBeCloseTo(9, 6);
    expect(stackCacheGiB(STACKS[1], 65536)).toBeCloseTo(2, 6);
    expect(stackCacheGiB(STACKS[3], 65536)).toBeCloseTo(1, 6);
  });
});

describe("routing (g3), the loop (g6) and drafting (g9)", () => {
  it("makes softmax and the square-root softplus add to 1, and sigmoid not", () => {
    const sums = ROUTERS.map((r) => r.fn(ROUTER_BASE).reduce((a, b) => a + b, 0));
    expect(sums[0]).toBeCloseTo(1, 9);
    expect(sums[2]).toBeCloseTo(1, 9);
    expect(sums[1]).toBeCloseTo(3.7, 1);
    const { chosen, pct } = routeTopK(ROUTERS[0].fn(ROUTER_BASE), 2);
    expect(chosen).toEqual([0, 1]);
    expect(pct[0] + pct[1]).toBeCloseTo(100, 9);
    expect(Math.round(pct[0])).toBe(67);
  });
  it("walks 48 layers at three trips and prices them 3.4 + 1.0 per extra trip", () => {
    expect(loopWalk(3)).toHaveLength(48);
    expect(loopWalk(1)).toHaveLength(24);
    expect(effectiveB(3)).toBeCloseTo(5.4, 9);
    expect(effectiveB(5)).toBeCloseTo(7.4, 9);
  });
  it("expects (1 - a^(g+1)) / (1 - a) tokens per pass, and a seeded draw that stops at the first mismatch", () => {
    expect(expectedTokens(0.9, 7)).toBeCloseTo(5.695, 3);
    expect(expectedTokens(0.8, 1)).toBeCloseTo(1.8, 9);
    expect(acceptedPrefix(7, 0.9)).toBe(3);
    expect(acceptedPrefix(4, 1)).toBe(4);
    for (const k of [2, 5, 7]) expect(acceptedPrefix(k, 0.6)).toBeLessThanOrEqual(k);
  });
  it("lists only models that are in the snapshot, for the switches (g8) and the lineage (g10)", () => {
    for (const id of [...MODES.flatMap((m) => m.who), ...LINEAGE.map((l) => l.id)]) expect(by(id), id).toBeDefined();
    expect(JSON.stringify(LINEAGE)).not.toMatch(/probe|tok\/s/);
  });
});

describe("ternary weights (g7)", () => {
  it("rounds to -1, 0, +1 times the mean absolute weight, and counts the shares", () => {
    const { q, scale } = absmeanTernary([0.5, -0.5, 0.05, 1.2]);
    expect(scale).toBeCloseTo(0.5625, 6);
    expect(Array.from(q).map((v) => Math.round(v / scale))).toEqual([1, -1, 0, 1]);
    const sh = ternaryShare([0.5, -0.5, 0.05, 1.2]);
    expect([sh.minus, sh.zero, sh.plus]).toEqual([0.25, 0.25, 0.5]);
    expect(sh.minus + sh.zero + sh.plus).toBeCloseTo(1, 12);
  });
  it("rounded-after collapses to chance on the circle while trained-ternary works (the figure's point)", () => {
    const s = new TernarySession("circle");
    while (s.epoch < 100) s.train(10);
    const last = (h: [number, number][]) => h[h.length - 1][1];
    expect(last(s.hist.full)).toBeGreaterThan(0.95);
    expect(last(s.hist.rounded)).toBeLessThan(0.6);
    expect(last(s.hist.tern)).toBeGreaterThan(0.9);
    // the trained ternary network really does use only three values per layer
    for (const w of s.tern.net.W) expect(new Set(Array.from(w).map((v) => Math.round((v / absmeanTernary(w).scale) * 1e6) / 1e6)).size).toBeLessThanOrEqual(3);
  });
  it("ternarise leaves the biases and the source network alone", () => {
    const n = new Net([2, 4, 1], { seed: 3 });
    const before = Array.from(n.W[0]);
    const t = ternarise(n);
    expect(Array.from(n.W[0])).toEqual(before);
    expect(Array.from(t.b[0])).toEqual(Array.from(n.b[0]));
  });
});

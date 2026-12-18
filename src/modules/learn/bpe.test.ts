import { describe, expect, it } from "vitest";

import { compression, encode, encodeTrace, idOf, show, trainBpe, wordCounts } from "@/modules/learn/lib/bpe";
import { CORPORA, groupOf, makeCorpus, tokenize } from "@/modules/learn/lib/corpus";

const corpus = makeCorpus(CORPORA.bpe.seed, CORPORA.bpe.sentences);

describe("corpus", () => {
  it("is the same text for the same seed, and different for another", () => {
    expect(makeCorpus(7, 50)).toBe(makeCorpus(7, 50));
    expect(makeCorpus(7, 50)).not.toBe(makeCorpus(8, 50));
  });
  it("is made of correctly spelt word forms", () => {
    const words = new Set(tokenize(makeCorpus(5, 3000)));
    for (const w of ["reads", "writing", "writer", "baking", "baker", "painter", "selling"]) expect(words.has(w), w).toBe(true);
    for (const w of ["writeer", "bakeing", "writeing", "studys"]) expect(words.has(w), w).toBe(false);
    for (const w of words) expect(groupOf(w) !== "other" || ["the", "is", "a", "city", "in", "of", "capital", "."].includes(w), w).toBe(true);
  });
});

describe("byte-pair encoding on characters", () => {
  const bpe = trainBpe(corpus, 160);
  it("by hand: the first merge is the most frequent adjacent pair, counted by word frequency", () => {
    const toy = "cat cat cat cat cats cats cats hat hat hat hat hat that that chat";
    const b = trainBpe(toy, 3);
    expect(b.merges[0]).toMatchObject({ a: "a", b: "t", count: 15 });
    // 51 symbols before, 15 merges of one pair later 36
    const before = [...wordCounts(toy)].reduce((s, [w, n]) => s + [...w].length * n, 0);
    expect(before).toBe(51);
    const after = [...wordCounts(toy)].reduce((s, [w, n]) => s + encodeTrace(trainBpe(toy, 1), w).tokens.length * n, 0);
    expect(after).toBe(36);
  });
  it("starts every word with a start mark and learns whole common words and endings", () => {
    expect(bpe.merges.length).toBe(160);
    expect(bpe.merges[0].count).toBeGreaterThanOrEqual(bpe.merges[1].count);
    expect(encodeTrace(bpe, "reading").tokens.length).toBeLessThanOrEqual(2);
    expect(encodeTrace(bpe, "painter").tokens.map(show).join(" ")).toBe("␣paint er");
    const trace = encodeTrace(bpe, "painter");
    expect(trace.steps[0].join("")).toBe("▁painter");
    expect(trace.steps[0].length).toBe(7);
    expect(trace.steps.at(-1)).toEqual(trace.tokens);
  });
  it("a word it has never seen costs more pieces than a common one, and every piece is in the vocabulary or flagged", () => {
    const rare = encodeTrace(bpe, "librarian").tokens;
    const common = encodeTrace(bpe, "reading").tokens;
    expect(rare.length).toBeGreaterThan(common.length);
    expect(encode(bpe, "mira reads the book .").length).toBe(5);
    expect(idOf(bpe, "▁the")).toBeGreaterThanOrEqual(0);
    expect(idOf(bpe, "ñ")).toBe(-1);
  });
  it("shortens the text more as merges accumulate", () => {
    const s = "mira is painting the old bridge .";
    const a = compression(trainBpe(corpus, 10), s).pieces;
    const b = compression(trainBpe(corpus, 40), s).pieces;
    const c = compression(bpe, s).pieces;
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
    expect(compression(trainBpe(corpus, 0), s).ratio).toBe(1);
  });
  it("stops early when every word is already a single piece", () => {
    expect(trainBpe("aa aa aa", 50).merges.length).toBe(1);
  });
});

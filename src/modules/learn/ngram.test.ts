import { describe, expect, it } from "vitest";

import { CORPORA, makeCorpus, tokenize } from "@/modules/learn/lib/corpus";
import { buildNgram, continuations, distinctContexts, perplexity, unseenShare } from "@/modules/learn/lib/ngram";

describe("n-gram counting", () => {
  const words = "the cat sat on the mat the cat ran the cat sat the dog sat".split(" ");
  it("estimates a bigram probability as a count over a count", () => {
    const c = continuations(buildNgram(words, 1), ["the"])!;
    expect(c.total).toBe(5);
    expect(c.rows.find((r) => r.word === "cat")).toMatchObject({ count: 3, p: 0.6 });
    expect(c.rows.reduce((s, r) => s + r.p, 0)).toBeCloseTo(1, 12);
  });
  it("has nothing to say about a context it never saw", () => {
    expect(continuations(buildNgram(words, 2), ["dog", "ran"])).toBeNull();
    expect(continuations(buildNgram(words, 2), ["cat"])).toBeNull();
  });
  it("uses only the last k words of the context", () => {
    expect(continuations(buildNgram(words, 1), ["a", "b", "the"])!.total).toBe(5);
  });
});

describe("the wall that counting hits, on the course corpus", () => {
  const train = tokenize(makeCorpus(CORPORA.ngram.seed, CORPORA.ngram.sentences));
  const held = tokenize(makeCorpus(CORPORA.held.seed, CORPORA.held.sentences));
  const V = new Set(train).size;
  const models = [1, 2, 3].map((k) => buildNgram(train, k));
  it("more of the held-out contexts are unseen as the context grows", () => {
    const u = models.map((m) => unseenShare(m, held));
    expect(u[0]).toBeLessThan(0.02);
    expect(u[1]).toBeGreaterThan(u[0]);
    expect(u[2]).toBeGreaterThan(u[1]);
    expect(u[2]).toBeGreaterThan(0.3);
  });
  it("the table of contexts grows, and held-out perplexity gets worse past two words", () => {
    const d = models.map(distinctContexts);
    expect(d[1]).toBeGreaterThan(d[0]);
    expect(d[2]).toBeGreaterThan(d[1]);
    const p = models.map((m) => perplexity(m, held, V));
    expect(p[2]).toBeGreaterThan(p[1]);
    expect(p[0]).toBeGreaterThan(1);
  });
});

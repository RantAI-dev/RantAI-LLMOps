/**
 * Lesson b2: trains word vectors on the course's own toy corpus (skip-gram with negative sampling), reduces them to two
 * dimensions for the scatter figure, and writes src/modules/learn/figures/embeddings.json.
 *
 *   node --experimental-strip-types scripts/learn/precompute-embeddings.mts
 *
 * Everything is seeded, so running it again gives the same file. The lesson's measured claims are asserted in
 * src/modules/learn/embeddings.test.ts, which also checks that the file still matches the corpus it came from.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const here = (p: string) => new URL(p, import.meta.url);
const corpusMod = await import(here("../../src/modules/learn/lib/corpus.ts").href);
const rngMod = await import(here("../../src/modules/learn/lib/rng.ts").href);
const { makeCorpus, tokenize, groupOf, CORPORA } = corpusMod as typeof import("../../src/modules/learn/lib/corpus.ts");
const { makeRng } = rngMod as typeof import("../../src/modules/learn/lib/rng.ts");

const DIM = 16;
const WINDOW = 3;
const NEG = 5;
const EPOCHS = 30;
const LR0 = 0.05;

const spec = CORPORA.embed;
const text = makeCorpus(spec.seed, spec.sentences);
const tokens = tokenize(text).filter((t: string) => t !== ".");
const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);

// Vocabulary in order of first appearance, with counts.
const index = new Map<string, number>();
const counts: number[] = [];
const ids: number[] = [];
for (const t of tokens) {
  let i = index.get(t);
  if (i === undefined) {
    i = index.size;
    index.set(t, i);
    counts.push(0);
  }
  counts[i]++;
  ids.push(i);
}
const words = [...index.keys()];
const V = words.length;

const rng = makeRng(11);
const init = () => Float64Array.from({ length: V * DIM }, () => (rng.next() - 0.5) / DIM);
const W = init(); // the vectors that are kept
const C = new Float64Array(V * DIM); // context vectors
const W0 = Float64Array.from(W);

// Negative sampling table: counts ^ 0.75.
const table: number[] = [];
counts.forEach((c, i) => {
  for (let k = 0; k < Math.max(1, Math.round(Math.pow(c, 0.75) / 3)); k++) table.push(i);
});

const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
let step = 0;
const total = EPOCHS * ids.length;
for (let e = 0; e < EPOCHS; e++) {
  for (let p = 0; p < ids.length; p++, step++) {
    const lr = LR0 * Math.max(0.1, 1 - step / total);
    const w = ids[p];
    for (let o = -WINDOW; o <= WINDOW; o++) {
      const q = p + o;
      if (o === 0 || q < 0 || q >= ids.length) continue;
      const pairs: [number, number][] = [[ids[q], 1]];
      for (let n = 0; n < NEG; n++) pairs.push([table[rng.int(table.length)], 0]);
      const grad = new Float64Array(DIM);
      for (const [c, label] of pairs) {
        let dot = 0;
        for (let d = 0; d < DIM; d++) dot += W[w * DIM + d] * C[c * DIM + d];
        const g = (sigmoid(dot) - label) * lr;
        for (let d = 0; d < DIM; d++) {
          grad[d] += g * C[c * DIM + d];
          C[c * DIM + d] -= g * W[w * DIM + d];
        }
      }
      for (let d = 0; d < DIM; d++) W[w * DIM + d] -= grad[d];
    }
  }
}

/** The two directions of greatest spread of a V x DIM matrix, by power iteration on the covariance. */
function pca2(M: Float64Array): number[][] {
  const mean = new Float64Array(DIM);
  for (let i = 0; i < V; i++) for (let d = 0; d < DIM; d++) mean[d] += M[i * DIM + d] / V;
  const X = Float64Array.from(M, (v, k) => v - mean[k % DIM]);
  const cov = Array.from({ length: DIM }, () => new Float64Array(DIM));
  for (let i = 0; i < V; i++) for (let a = 0; a < DIM; a++) for (let b = 0; b < DIM; b++) cov[a][b] += (X[i * DIM + a] * X[i * DIM + b]) / V;
  const axes: Float64Array[] = [];
  for (let k = 0; k < 2; k++) {
    let v = Float64Array.from({ length: DIM }, (_, d) => Math.sin(d * 1.7 + k + 1));
    for (let it = 0; it < 200; it++) {
      const nv = new Float64Array(DIM);
      for (let a = 0; a < DIM; a++) for (let b = 0; b < DIM; b++) nv[a] += cov[a][b] * v[b];
      for (const u of axes) {
        let dot = 0;
        for (let d = 0; d < DIM; d++) dot += nv[d] * u[d];
        for (let d = 0; d < DIM; d++) nv[d] -= dot * u[d];
      }
      const n = Math.hypot(...nv) || 1;
      v = nv.map((x) => x / n);
    }
    axes.push(v);
  }
  const out = Array.from({ length: V }, (_, i) => axes.map((u) => u.reduce((s, x, d) => s + x * X[i * DIM + d], 0)));
  const span = Math.max(...out.flat().map(Math.abs)) || 1;
  return out.map((p) => p.map((x) => x / span));
}

const round = (x: number, k = 4) => Math.round(x * 10 ** k) / 10 ** k;
const out = {
  meta: { script: "scripts/learn/precompute-embeddings.mts", corpus: spec, corpusHash: hash, dim: DIM, window: WINDOW, negatives: NEG, epochs: EPOCHS, tokens: ids.length },
  words,
  groups: words.map((w) => groupOf(w)),
  counts,
  vectors: words.map((_, i) => Array.from(W.slice(i * DIM, (i + 1) * DIM), (x) => round(x))),
  xyTrained: pca2(W).map((p) => p.map((x) => round(x))),
  xyRandom: pca2(W0).map((p) => p.map((x) => round(x))),
};
writeFileSync(here("../../src/modules/learn/figures/embeddings.json"), JSON.stringify(out));
console.log(`vocabulary ${V}, tokens ${ids.length}, corpus hash ${hash}`);

// A look at what was learned, for whoever reads the log.
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
const near = (v: number[], skip: string[]) =>
  words
    .map((w, i) => ({ w, c: cos(v, out.vectors[i]) }))
    .filter((x) => !skip.includes(x.w))
    .sort((a, b) => b.c - a.c)
    .slice(0, 3)
    .map((x) => `${x.w} ${x.c.toFixed(2)}`)
    .join(", ");
for (const w of ["mira", "reads", "book", "oslo", "norway"]) console.log(`near ${w}: ${near(out.vectors[index.get(w)!], [w])}`);
const sub = (a: string, b: string, c: string) => out.vectors[index.get(a)!].map((x, d) => x - out.vectors[index.get(b)!][d] + out.vectors[index.get(c)!][d]);
for (const [a, b, c] of [["oslo", "norway", "chile"], ["tokyo", "japan", "peru"], ["nairobi", "kenya", "egypt"], ["mira", "reads", "writes"]]) console.log(`${a} - ${b} + ${c}: ${near(sub(a, b, c), [a, b, c])}`);

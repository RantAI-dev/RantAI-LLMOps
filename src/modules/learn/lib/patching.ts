import { MICRO_ITEMS, MICRO_VOCAB, microEncode } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, forward, type MicroParams, type Trace } from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";

/**
 * Activation patching on the micro transformer (lesson W3). A clean ledger prompt and a corrupted one of the same length differ in one
 * item of the first list; the prompt stops after the first item of the second list, so the answer is the item that followed it.
 * Each cell of the map runs the corrupted prompt once with ONE activation copied in from the clean run.
 */
export type Site = "resid" | "attn" | "mlp";
/** The rows of the map, top to bottom: the stream entering block 0 (the embeddings), what each block writes, the stream before the final norm. */
export const PATCH_SITES: readonly { site: Site; layer: number; name: string }[] = [
  { site: "resid", layer: 0, name: "embedding" },
  { site: "attn", layer: 0, name: "attn 0" },
  { site: "mlp", layer: 0, name: "MLP 0" },
  { site: "resid", layer: 1, name: "resid 1" },
  { site: "attn", layer: 1, name: "attn 1" },
  { site: "mlp", layer: 1, name: "MLP 1" },
  { site: "resid", layer: 2, name: "final" },
];

const D = MICRO_CONFIG.dim;
const V = MICRO_CONFIG.vocab;

type Record3 = { resid: Float64Array[]; attn: Float64Array[]; mlp: Float64Array[] };

/** One run, with every site's activation kept (rec) and, if `patch` is given, one of them replaced by the same site of another run. */
export function runPatched(
  params: MicroParams,
  ids: readonly number[],
  patch?: { site: Site; layer: number; pos: number; src: Record3 },
): { tr: Trace; rec: Record3 } {
  const rec: Record3 = { resid: [], attn: [], mlp: [] };
  const put = (site: Site, layer: number, arr: Float64Array) => {
    if (patch && patch.site === site && patch.layer === layer) {
      const from = patch.src[site][layer];
      for (let d = 0; d < D; d++) arr[patch.pos * D + d] = from[patch.pos * D + d];
    }
    rec[site][layer] = Float64Array.from(arr);
  };
  const tr = forward(MICRO_CONFIG, params, ids, {
    hook: (stage, x) => put("resid", stage, x),
    sublayer: (site, layer, out) => put(site, layer, out),
  });
  return { tr, rec };
}

const logSoftmaxAt = (tr: Trace, w: number): number => {
  const o = (tr.T - 1) * V;
  let m = -Infinity;
  for (let v = 0; v < V; v++) m = Math.max(m, tr.logits[o + v]);
  let s = 0;
  for (let v = 0; v < V; v++) s += Math.exp(tr.logits[o + v] - m);
  return tr.logits[o + w] - m - Math.log(s);
};
const ldOf = (tr: Trace, a: number, b: number) => tr.logits[(tr.T - 1) * V + a] - tr.logits[(tr.T - 1) * V + b];
const argmaxLast = (tr: Trace) => {
  let b = 0;
  for (let v = 1; v < V; v++) if (tr.logits[(tr.T - 1) * V + v] > tr.logits[(tr.T - 1) * V + b]) b = v;
  return b;
};

export type LedgerTrace = {
  words: string[];
  corruptWords: string[];
  T: number;
  /** grid[metric][row of PATCH_SITES][position] = share of the gap between the corrupted and the clean answer that this patch brings back. */
  grid: { ld: number[][]; prob: number[][] };
  /** Direct logit attribution of the clean run at the last position, in nats of logit difference: embedding, attn 0, MLP 0, attn 1, MLP 1. */
  dla: [string, number][];
  answer: string;
  other: string;
  ld: [number, number];
  p: [number, number];
  /** Both runs answer as they should (the clean one with `answer`, the corrupted one with `other`). */
  ok: boolean;
};

/** Four distinct items, the prompt "ledger : a b c d ; a" and the same with the second item swapped for a fifth one. */
export function traceLedger(params: MicroParams, seed: number): LedgerTrace {
  const r = makeRng(seed);
  const pick = r.shuffle([...MICRO_ITEMS]).slice(0, 5);
  const list = pick.slice(0, 4);
  const cleanWords = ["ledger", ":", ...list, ";", list[0]];
  const corruptWords = cleanWords.map((w, i) => (i === 3 ? pick[4] : w));
  const ic = microEncode(cleanWords.join(" "));
  const ix = microEncode(corruptWords.join(" "));
  const a = ic[3];
  const b = ix[3];
  const T = ic.length;
  const clean = runPatched(params, ic);
  const bad = runPatched(params, ix);
  const grid = { ld: [] as number[][], prob: [] as number[][] };
  const ld0 = ldOf(bad.tr, a, b);
  const ld1 = ldOf(clean.tr, a, b);
  const p0 = Math.exp(logSoftmaxAt(bad.tr, a));
  const p1 = Math.exp(logSoftmaxAt(clean.tr, a));
  for (const s of PATCH_SITES) {
    const rl: number[] = [];
    const rp: number[] = [];
    for (let pos = 0; pos < T; pos++) {
      const o = runPatched(params, ix, { site: s.site, layer: s.layer, pos, src: clean.rec }).tr;
      rl.push((ldOf(o, a, b) - ld0) / (ld1 - ld0));
      rp.push((Math.exp(logSoftmaxAt(o, a)) - p0) / (p1 - p0));
    }
    grid.ld.push(rl);
    grid.prob.push(rp);
  }
  const t = T - 1;
  const dir = new Float64Array(D);
  for (let d = 0; d < D; d++) dir[d] = params.finalNorm[d] * (params.emb[a * D + d] - params.emb[b * D + d]);
  const along = (arr: Float64Array) => {
    let s = 0;
    for (let d = 0; d < D; d++) s += arr[t * D + d] * dir[d];
    return s * clean.tr.rf[t];
  };
  const dla: [string, number][] = [
    ["embedding", along(clean.rec.resid[0])],
    ["attn 0", along(clean.rec.attn[0])],
    ["MLP 0", along(clean.rec.mlp[0])],
    ["attn 1", along(clean.rec.attn[1])],
    ["MLP 1", along(clean.rec.mlp[1])],
  ];
  return {
    words: cleanWords,
    corruptWords,
    T,
    grid,
    dla,
    answer: MICRO_VOCAB[a],
    other: MICRO_VOCAB[b],
    ld: [ld1, ld0],
    p: [p1, p0],
    ok: argmaxLast(clean.tr) === a && argmaxLast(bad.tr) === b,
  };
}

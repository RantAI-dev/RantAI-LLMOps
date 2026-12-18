import weights from "@/modules/learn/figures/micro/weights.json";
import { MICRO_VOCAB, inMicroVocab, microEncode } from "@/modules/learn/lib/corpus";
import { MICRO_CONFIG, deserializeParams, forward, type Trace } from "@/modules/learn/lib/micro";

/** The trained micro transformer, loaded once and shared by every track C figure on a page. */
export const CFG = MICRO_CONFIG;
export const PARAMS = deserializeParams(weights.params as never);
export const META = weights.meta;
export const HEAD_DIM = CFG.dim / CFG.heads;

export const word = (id: number): string => MICRO_VOCAB[id] ?? "?";

/** Sentences the figures start from. */
export const PRESET_SENTENCES: { id: string; label: string; text: string }[] = [
  { id: "ledger3", label: "Ledger of 3", text: "ledger : iron tin gold ; iron tin gold ." },
  { id: "ledger4", label: "Ledger of 4", text: "ledger : ruby jade opal pearl ; ruby jade opal pearl ." },
  { id: "plain", label: "Plain sentence", text: "ana reads the book ." },
  { id: "plain2", label: "Another plain one", text: "fay mends the lamp ." },
];

/** Parses a typed sentence. `ok` is false (with a message) for words outside the 44 or a text longer than the context. */
export function parseSentence(text: string): { ok: true; words: string[]; ids: number[] } | { ok: false; message: string } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { ok: false, message: "Type at least one word." };
  const unknown = words.find((w) => !inMicroVocab(w));
  if (unknown) return { ok: false, message: `“${unknown}” is not one of the model's 44 words.` };
  if (words.length > CFG.ctx) return { ok: false, message: `At most ${CFG.ctx} words fit in the model's context.` };
  return { ok: true, words, ids: microEncode(text) };
}

const cache = new Map<string, Trace>();
/** The model's whole forward pass on a sentence, memoised by its text. */
export function runText(text: string): Trace {
  const key = text.trim();
  let tr = cache.get(key);
  if (!tr) {
    tr = forward(CFG, PARAMS, microEncode(key));
    if (cache.size > 40) cache.clear();
    cache.set(key, tr);
  }
  return tr;
}

/** Probabilities for the word after position `t`. */
export function probsAt(tr: Trace, t: number): Float64Array {
  const V = CFG.vocab;
  const out = new Float64Array(V);
  let max = -Infinity;
  for (let v = 0; v < V; v++) max = Math.max(max, tr.logits[t * V + v]);
  let sum = 0;
  for (let v = 0; v < V; v++) {
    out[v] = Math.exp(tr.logits[t * V + v] - max);
    sum += out[v];
  }
  for (let v = 0; v < V; v++) out[v] /= sum;
  return out;
}

/** The `n` most likely word ids of a probability row. */
export function topWords(p: ArrayLike<number>, n: number): { id: number; p: number }[] {
  return Array.from({ length: p.length }, (_, i) => ({ id: i, p: p[i] })).sort((a, b) => b.p - a.p).slice(0, n);
}

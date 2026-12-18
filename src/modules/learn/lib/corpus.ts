/**
 * The course's own toy corpus: short sentences built from small word lists, generated from a seed so every figure and every
 * measured claim sees the same text. It has no imports on purpose: scripts/learn/precompute-embeddings.mts loads this file
 * straight from Node.
 */

export const NAMES = ["mira", "tomas", "ilse", "oren", "kavi", "dena", "lucan", "perrin"];
export const VERBS = ["read", "write", "paint", "repair", "build", "bake", "sell", "mend"];
export const OBJECTS = ["book", "lamp", "bridge", "letter", "garden", "boat", "clock", "map", "door", "wall"];
export const ADJECTIVES = ["old", "red", "small", "heavy", "quiet", "broken"];
/** Country and capital pairs: the one relation in the corpus that is a consistent direction. */
export const PAIRS: [country: string, capital: string][] = [
  ["norway", "oslo"],
  ["chile", "santiago"],
  ["kenya", "nairobi"],
  ["japan", "tokyo"],
  ["peru", "lima"],
  ["egypt", "cairo"],
];

/** Small, fast, seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The person who does it: write becomes writer, read becomes reader. */
const agent = (verb: string): string => (verb.endsWith("e") ? `${verb}r` : `${verb}er`);

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** One sentence of the corpus, as a string ending in " ." */
function sentence(r: () => number): string {
  const kind = Math.floor(r() * 10);
  const name = pick(r, NAMES);
  const verb = pick(r, VERBS);
  const obj = pick(r, OBJECTS);
  if (kind < 3) return `${name} ${verb}s the ${obj} .`;
  if (kind < 5) return `${name} is ${verb.replace(/e$/, "")}ing the ${obj} .`;
  if (kind < 6) return `the ${agent(verb)} ${verb}s the ${obj} .`;
  if (kind < 8) return `${name} ${verb}s the ${pick(r, ADJECTIVES)} ${obj} .`;
  const [country, capital] = pick(r, PAIRS);
  return kind === 8 ? `the capital of ${country} is ${capital} .` : `${capital} is a city in ${country} .`;
}

/** `count` sentences from `seed`, one per line. */
export function makeCorpus(seed: number, count: number): string {
  const r = seeded(seed);
  const lines: string[] = [];
  for (let i = 0; i < count; i++) lines.push(sentence(r));
  return lines.join("\n");
}

/** Words are whatever sits between spaces; the full stop is a word of its own. */
export function tokenize(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** Which kind of word each one is, for colouring figures. */
export function groupOf(word: string): "name" | "verb" | "object" | "adjective" | "country" | "capital" | "other" {
  if (NAMES.includes(word)) return "name";
  if (OBJECTS.includes(word)) return "object";
  if (ADJECTIVES.includes(word)) return "adjective";
  if (PAIRS.some((p) => p[0] === word)) return "country";
  if (PAIRS.some((p) => p[1] === word)) return "capital";
  if (VERBS.some((v) => word === `${v}s` || word === `${v.replace(/e$/, "")}ing` || word === agent(v))) return "verb";
  return "other";
}

/** The seeds and sizes the figures and the precompute script agree on. */
export const CORPORA = {
  bpe: { seed: 7, sentences: 500 },
  ngram: { seed: 3, sentences: 100 },
  /** Text the n-gram model never trained on. */
  held: { seed: 99, sentences: 400 },
  embed: { seed: 5, sentences: 3000 },
} as const;

/* ------------------------------------------------------------------------------------------------------------------ *
 * The micro transformer's corpus (lessons of track C). A vocabulary of exactly 44 words and two kinds of sentence:
 *   plain   "ana reads the book ."                  a tiny grammar; each verb goes with two of the six objects
 *   ledger  "ledger : iron tin gold ; iron tin gold ."   a list of distinct items, then the same list again
 * The second half of a ledger sentence cannot be predicted from the grammar. It can only be predicted by finding the
 * earlier occurrence of the item just read and copying what came after it, which is what an induction head does.
 * ------------------------------------------------------------------------------------------------------------------ */

export const MICRO_STRUCT = [".", ":", ";", "ledger", "the"] as const;
export const MICRO_NAMES = ["ana", "ben", "cy", "dee", "eli", "fay"] as const;
export const MICRO_VERBS = ["reads", "writes", "paints", "mends", "sells", "bakes"] as const;
export const MICRO_OBJECTS = ["book", "letter", "map", "lamp", "door", "clock"] as const;
export const MICRO_ITEMS = [
  "iron", "tin", "gold", "lead", "zinc", "ruby", "jade", "opal", "onyx", "pearl", "amber",
  "coal", "salt", "oak", "elm", "ash", "fir", "pine", "maple", "birch", "rust",
] as const;
export const MICRO_VOCAB: readonly string[] = [...MICRO_STRUCT, ...MICRO_NAMES, ...MICRO_VERBS, ...MICRO_OBJECTS, ...MICRO_ITEMS];

const MICRO_ID = new Map(MICRO_VOCAB.map((w, i) => [w, i]));
/** Token ids of a space-separated text; throws on a word outside the 44. */
export function microEncode(text: string): number[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const id = MICRO_ID.get(w);
      if (id === undefined) throw new Error(`"${w}" is not in the micro vocabulary`);
      return id;
    });
}
export const microDecode = (ids: ArrayLike<number>): string => Array.from(ids, (i) => MICRO_VOCAB[i] ?? "?").join(" ");
/** Is this word in the 44? (For input boxes.) */
export const inMicroVocab = (w: string): boolean => MICRO_ID.has(w);

export type MicroKind = "plain" | "ledger";

/** One sentence as words. `n` is the length of the ledger list when the kind is "ledger". */
export function microSentence(r: () => number, kind: MicroKind, n = 3 + Math.floor(r() * 3)): string[] {
  if (kind === "plain") {
    const v = Math.floor(r() * MICRO_VERBS.length);
    const o = (v + Math.floor(r() * 2)) % MICRO_OBJECTS.length;
    return [pick(r, MICRO_NAMES), MICRO_VERBS[v], "the", MICRO_OBJECTS[o], "."];
  }
  const pool = [...MICRO_ITEMS];
  const items: string[] = [];
  for (let i = 0; i < n; i++) items.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return ["ledger", ":", ...items, ";", ...items, "."];
}

/** A stream of `count` sentences, half of them ledger sentences, as token ids. Also returns where each sentence starts. */
export function makeMicroStream(seed: number, count: number, ledgerShare = 0.5): { tokens: Int32Array; starts: number[]; kinds: MicroKind[] } {
  const r = seeded(seed);
  const out: number[] = [];
  const starts: number[] = [];
  const kinds: MicroKind[] = [];
  for (let i = 0; i < count; i++) {
    const kind: MicroKind = r() < ledgerShare ? "ledger" : "plain";
    starts.push(out.length);
    kinds.push(kind);
    for (const w of microSentence(r, kind)) out.push(MICRO_ID.get(w)!);
  }
  return { tokens: Int32Array.from(out), starts, kinds };
}

/** Corpora of the micro transformer: the one it is trained on and the one it is judged on. */
export const MICRO_CORPORA = { train: { seed: 11, sentences: 6000 }, held: { seed: 12, sentences: 400 } } as const;

/** Consecutive, non-overlapping windows of `len` tokens from a stream (the last partial one is dropped). */
export function microWindows(tokens: Int32Array, len: number): Int32Array[] {
  const out: Int32Array[] = [];
  for (let i = 0; i + len <= tokens.length; i += len) out.push(tokens.slice(i, i + len));
  return out;
}

/** Where the predictable copy positions are in a ledger sentence: for the words of `sentence`, the positions whose next token is a copy. */
export function ledgerPositions(sentence: readonly string[]): { n: number; first: number; copy: number[]; close: number } {
  const semi = sentence.indexOf(";");
  const n = semi - 2;
  // the sentence is: ledger : x1..xn ; x1..xn .  so the ';' is at 2 + n and the second list starts at 3 + n
  return { n, first: semi, copy: Array.from({ length: n - 1 }, (_, i) => semi + 1 + i), close: semi + n };
}

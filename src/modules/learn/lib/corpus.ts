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

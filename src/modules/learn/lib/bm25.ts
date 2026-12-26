/**
 * Retrieval over a small corpus (lesson P3): BM25, a toy dense encoder and a hybrid of the two. The corpus is five short documents of a
 * made-up cycling-holiday company; a query's answer is a set of sentence ids ("2.1" = document 2, sentence 1), so recall@k is the share of
 * answer sentences inside the top k chunks. The "dense" encoder is a stand-in (hashed character trigrams plus a twelve-entry synonym table
 * for what a trained encoder learns about meaning), not an embedding model.
 */

export type RagDoc = { name: string; s: string[] };
export const RAG_DOCS: RagDoc[] = [
  {
    name: "Booking",
    s: [
      "A place on any tour is held for 48 hours once the booking form is sent.",
      "A deposit of 20 % secures the booking; the balance is due six weeks before departure.",
      "If the booking page shows error E-217, the card issuer declined the payment and nothing was charged.",
      "Group bookings of eight riders or more get one guide to themselves.",
    ],
  },
  {
    name: "Cancellations",
    s: [
      "Cancel more than six weeks before departure and the deposit is returned in full.",
      "Between six and two weeks before departure, half of the tour price is reimbursed.",
      "Inside two weeks nothing is returned unless the place can be resold.",
      "If we cancel a tour for any reason, every payment is refunded within ten days.",
    ],
  },
  {
    name: "Bikes",
    s: [
      "Every tour includes a hybrid bicycle fitted to your height on the first morning.",
      "Electric bikes cost 15 euros a day extra and their battery lasts about 70 km on hills.",
      "Riders may bring their own cycle, but it must pass the mechanic's check.",
      "Helmets are lent free of charge and must be worn on every ride.",
    ],
  },
  {
    name: "Travel",
    s: [
      "Tours start at the railway station at 9:30 on the first day.",
      "If your train is delayed, ring the guide and the van will collect you later.",
      "Luggage travels by van between hotels, one bag of up to 20 kg per rider.",
      "Dogs and other animals cannot travel in the van or join a ride.",
    ],
  },
  {
    name: "Riders",
    s: [
      "Riders under 12 ride on a tag-along fixed to an adult's bike.",
      "Children from 12 to 16 may ride their own bike with a parent in the group.",
      "Daily distances are between 40 and 65 km on quiet roads.",
      "Travel insurance that covers cycling is required for every rider.",
    ],
  },
];

export type RagQuery = { q: string; gold: string[] };
export const RAG_QUERIES: RagQuery[] = [
  { q: "Can I get my money back if I cancel?", gold: ["1.0", "1.1", "1.2"] },
  { q: "E-217 when I try to pay", gold: ["0.2"] },
  { q: "can I bring my dog", gold: ["3.3"] },
  { q: "how far does the electric bike battery go", gold: ["2.1"] },
  { q: "my train is running late", gold: ["3.1"] },
  { q: "is a helmet compulsory", gold: ["2.3"] },
  { q: "how much is the deposit", gold: ["0.1"] },
  { q: "minimum age for kids", gold: ["4.0", "4.1"] },
  { q: "what is a tag-along", gold: ["4.0"] },
  { q: "luggage limit 20 kg", gold: ["3.2"] },
];

const STOP = new Set("a an the of to and or is are be on in at for if my i me can do does how what any it its your you we our by with from more than must may per get go much".split(" "));
/** A one-line stemmer: "dogs" → "dog", "batteries" → "batterie" is not attempted; only a plural s (and es after a non-s) is cut. */
export const stem = (w: string): string => (w.length > 4 && w.endsWith("es") && !w.endsWith("ses") ? w.slice(0, -1) : w).replace(/(.{3,})s$/, "$1");
export const tokenize = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9%\- ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map(stem);

export type Chunk = { doc: string; ids: string[]; text: string; toks: string[]; vec?: Float64Array };

/** Chunks of `size` consecutive sentences of one document, not overlapping. */
export function ragChunks(size: number): Chunk[] {
  const out: Chunk[] = [];
  RAG_DOCS.forEach((d, di) => {
    for (let i = 0; i < d.s.length; i += size) {
      const ids: string[] = [];
      const parts: string[] = [];
      for (let j = i; j < Math.min(d.s.length, i + size); j++) {
        ids.push(`${di}.${j}`);
        parts.push(d.s[j]);
      }
      const text = parts.join(" ");
      out.push({ doc: d.name, ids, text, toks: tokenize(text) });
    }
  });
  return out;
}

export type Bm25 = { scores: number[]; terms: { t: string; df: number; idf: number }[]; avgdl: number; N: number };

/** Okapi BM25 (Robertson and Zaragoza 2009) with the "+1" idf that never goes negative: idf = ln(1 + (N − df + ½) / (df + ½)). */
export function bm25Scores(chunks: readonly Chunk[], query: string, k1 = 1.2, b = 0.75): Bm25 {
  const N = chunks.length;
  const avgdl = chunks.reduce((s, c) => s + c.toks.length, 0) / N;
  const qt = [...new Set(tokenize(query))];
  const df: Record<string, number> = {};
  const idf: Record<string, number> = {};
  for (const t of qt) {
    df[t] = chunks.filter((c) => c.toks.includes(t)).length;
    idf[t] = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
  }
  const scores = chunks.map((c) => {
    const dl = c.toks.length;
    let s = 0;
    for (const t of qt) {
      const tf = c.toks.filter((x) => x === t).length;
      if (tf) s += (idf[t] * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / avgdl));
    }
    return s;
  });
  return { scores, terms: qt.map((t) => ({ t, df: df[t], idf: idf[t] })), avgdl, N };
}

const CONCEPTS = [
  ["refund", "reimburse", "money", "returned", "repay"],
  ["cancel", "cancellation"],
  ["dog", "animal", "pet", "cat"],
  ["bike", "bicycle", "cycle", "ebike"],
  ["electric", "battery", "e-bike"],
  ["late", "delay", "delayed", "running"],
  ["train", "railway", "station"],
  ["helmet", "head"],
  ["compulsory", "must", "required", "mandatory"],
  ["child", "children", "kid", "under", "age", "young"],
  ["deposit", "payment", "pay", "price", "cost", "euro", "charge", "charged"],
  ["far", "distance", "km", "last", "range"],
];
const CONCEPT_OF: Record<string, number> = {};
CONCEPTS.forEach((ws, i) =>
  ws.forEach((w) => {
    CONCEPT_OF[w] = i;
    CONCEPT_OF[stem(w)] = i;
  }),
);
const DIM = 192;
const TRI_W = 0.35;

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The toy encoder: hashed character trigrams (they see "refund" inside "refunded") plus a weight on the word's concept, L2-normalised. */
export function embed(text: string): Float64Array {
  const v = new Float64Array(DIM + CONCEPTS.length);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9%\- ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
  for (const w of words) {
    const g = `#${w}#`;
    for (let i = 0; i + 3 <= g.length; i++) v[hash32(g.slice(i, i + 3)) % DIM] += TRI_W;
    const c = CONCEPT_OF[w] ?? CONCEPT_OF[stem(w)];
    if (c != null) v[DIM + c] += 4;
  }
  let s = 0;
  for (const x of v) s += x * x;
  s = Math.sqrt(s) || 1;
  return v.map((x) => x / s);
}

export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

const minmax = (xs: readonly number[]): number[] => {
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return xs.map((x) => (hi - lo > 1e-12 ? (x - lo) / (hi - lo) : 0));
};

export type Method = "bm25" | "dense" | "hybrid";

/** Ranks the chunks for a query. Hybrid is α · (BM25 scaled to [0, 1]) + (1 − α) · (dense scaled to [0, 1]). */
export function ragRank(chunks: Chunk[], query: string, method: Method, alpha = 0.5) {
  const bm = bm25Scores(chunks, query);
  const qv = embed(query);
  const dense = chunks.map((c) => cosine(qv, c.vec ?? (c.vec = embed(c.text))));
  const nb = minmax(bm.scores);
  const nd = minmax(dense);
  const score = method === "bm25" ? bm.scores : method === "dense" ? dense : nb.map((x, i) => alpha * x + (1 - alpha) * nd[i]);
  const order = chunks.map((_, i) => i).sort((a, b) => score[b] - score[a] || a - b);
  return { order, score, bm, dense };
}

/** Share of the answer sentences that sit inside the top k chunks (null when the query has no answer key). */
export function recallAt(chunks: readonly Chunk[], order: readonly number[], gold: readonly string[] | null, k: number): number | null {
  if (!gold || !gold.length) return null;
  const got = new Set(order.slice(0, k).flatMap((i) => chunks[i].ids));
  return gold.filter((g) => got.has(g)).length / gold.length;
}

/** Mean recall@k of a method over the ten built-in queries. */
export function meanRecall(chunks: Chunk[], method: Method, k: number, alpha = 0.5): number {
  let sum = 0;
  for (const Q of RAG_QUERIES) sum += recallAt(chunks, ragRank(chunks, Q.q, method, alpha).order, Q.gold, k) ?? 0;
  return sum / RAG_QUERIES.length;
}

export const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

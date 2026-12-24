/**
 * A toy web crawl and the pipeline that turns it into a training corpus (lesson S5). Every stage is a real computation on the words
 * of the pages: a language score, repetition and symbol ratios, a small quality score, a hash for exact copies, MinHash signatures
 * with locality-sensitive hashing for near copies, and an 8-gram overlap test against a pretend test set.
 *
 * The pages are generated from a fixed seed out of small word pools, so each filter has something real to find; nothing here is
 * web data. Plain functions on typed arrays, importable by Node's strip-types (the probe script does).
 */
import { makeRng, type Rng } from "@/modules/learn/lib/rng";

const split = (s: string) => s.split(" ");

export const POOL = {
  en: split(
    "time year people way day man thing woman life child world school state family student group country problem hand part place case week company system program question work government number night point home water room mother area money story fact month lot right study book eye job word business issue side kind head house service friend father power hour game line end member law car city community name president team minute idea kid body information back parent face others level office door health person art war history party result change morning reason research girl guy moment air teacher force education foot boy age policy music market sense nation plan college interest death experience effect use class control care field development role effort rate heart drug show leader light voice wife police mind price report decision son view relationship town road arm difference value building action model season society tax director position player record paper space ground form event official matter center couple site project activity star table need court oil situation cost industry figure street image phone data picture practice piece land product doctor wall patient worker news test movie north love support technology step baby computer type attention film tree source organization hair window culture chance brother energy period course summer plant opportunity term letter condition choice",
  ),
  spam: split("buy cheap click free win deal offer now best sale discount bonus casino pills limited hurry"),
  boiler: split("home login menu cookies subscribe share privacy terms contact next previous search sitemap"),
  de: split("und der die das nicht ist mit auf für sich dem eine auch wird bei nach über"),
  fr: split("le la les et des est pas une dans pour qui sur avec plus mais nous comme"),
  id: split("dan yang di itu dengan tidak ini dari untuk akan pada juga saya ada oleh"),
  es: split("el que los por una para con como pero sus más esta entre cuando muy sin"),
  tox: split("tox1 tox2 tox3 tox4 tox5"),
  sym: split("# | » ... ★ ©"),
} as const;

const EN_SET = new Set<string>([...POOL.en, ...POOL.spam, ...POOL.boiler]);
const HQ_SET = new Set<string>(POOL.en);
const BOIL_SET = new Set<string>(POOL.boiler);
const SYM_SET = new Set<string>(POOL.sym);
const TOX_SET = new Set<string>(POOL.tox);

export type Doc = { id: number; site: number; raw: string[]; dupOf: number; near: boolean; good: boolean };
export type Crawl = { docs: Doc[]; bench: string[][] };

/** 360 pages: 12 sites with their own menus, five languages, spam, symbol soup, a few toxic and personal-data tokens, exact and near copies, and four test-set passages quoted here and there. */
export function makeCrawl(seed = 20240601): Crawl {
  const rng: Rng = makeRng(seed);
  const pick = <T,>(a: readonly T[]): T => a[rng.int(a.length)];
  const words = (pool: readonly string[], n: number) => Array.from({ length: n }, () => pick(pool));
  const sites = Array.from({ length: 12 }, () => words(POOL.boiler, 8 + rng.int(10)));
  const bench = Array.from({ length: 4 }, () => words(POOL.en, 24));
  const docs: Doc[] = [];
  const body = (): { w: string[]; good: boolean } => {
    const lang = rng.next() < 0.64 ? "en" : pick(["de", "fr", "id", "es"] as const);
    const n = 40 + rng.int(140);
    let w: string[];
    let good = false;
    if (lang !== "en") w = Array.from({ length: n }, () => (rng.next() < 0.12 ? pick(POOL.en) : pick(POOL[lang])));
    else {
      const q = rng.next();
      const spamShare = q < 0.22 ? 0.45 : q < 0.38 ? 0.14 : 0.02;
      good = q >= 0.38;
      w = Array.from({ length: n }, () => (rng.next() < spamShare ? pick(POOL.spam) : pick(POOL.en)));
      if (q < 0.1) {
        const rep = pick(POOL.spam); // repetitive spam
        for (let i = 0; i < n; i += 3) w[i] = rep;
      }
      if (rng.next() < 0.07) {
        good = false; // symbol soup
        for (let i = 0; i < n; i += 6) w[i] = pick(POOL.sym);
      }
      if (rng.next() < 0.06) {
        good = false; // toxic
        for (let i = 0; i < n; i += 18) w[i] = pick(POOL.tox);
      }
      if (rng.next() < 0.12) w.splice(rng.int(n), 0, rng.next() < 0.5 ? "EMAIL" : "PHONE"); // personal data
      if (rng.next() < 0.035) w.splice(rng.int(n), 0, ...pick(bench)); // quotes the test set
    }
    return { w, good };
  };
  const content = (d: Doc) => d.raw.filter((w) => !BOIL_SET.has(w));
  for (let i = 0; i < 360; i++) {
    const site = rng.int(sites.length);
    const roll = rng.next();
    const goods = docs.filter((d) => d.good);
    const wrap = (ws: string[], extra: Partial<Doc>): Doc => ({ id: i, site, raw: [...sites[site], ...ws, ...sites[site].slice(0, 4)], dupOf: -1, near: false, good: false, ...extra });
    if (roll < 0.07 && docs.length > 10) {
      const src = docs[rng.int(docs.length)]; // an exact copy
      docs.push({ ...src, id: i, raw: src.raw.slice(), dupOf: src.id });
    } else if (roll < 0.25 && goods.length > 4) {
      const src = goods[rng.int(goods.length)]; // a near copy: 2 to 15 % of the words changed
      const w = content(src);
      const k = Math.max(1, Math.floor(w.length * (0.02 + 0.13 * rng.next())));
      for (let j = 0; j < k; j++) w[rng.int(w.length)] = pick(POOL.en);
      docs.push(wrap(w, { dupOf: src.id, near: true, good: true }));
    } else if (roll < 0.34 && goods.length > 4) {
      const src = goods[rng.int(goods.length)]; // syndication: part of another page, plus new text
      const w = content(src);
      const keep = Math.floor(w.length * (0.4 + 0.4 * rng.next()));
      const fresh = body();
      docs.push(wrap([...w.slice(0, keep), ...fresh.w.slice(0, Math.floor(fresh.w.length * 0.5))], { good: fresh.good }));
    } else if (roll < 0.41) docs.push(wrap(words(POOL.en, 4 + rng.int(10)), {})); // a navigation page
    else {
      const b = body();
      docs.push(wrap(b.w, { good: b.good }));
    }
  }
  return { docs, bench };
}

// ---------------------------------------------------------------------------------------------------------------------
// MinHash
// ---------------------------------------------------------------------------------------------------------------------

/** 32-bit FNV-1a of a string. */
export const hash32 = (str: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
};
const mix = (x: number, s: number): number => {
  let z = (x ^ s) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
};

/** The sorted set of hashed n-word shingles of a text. */
export function shingles(ws: readonly string[], n = 3): Uint32Array {
  const out = new Set<number>();
  for (let i = 0; i + n <= ws.length; i++) out.add(hash32(ws.slice(i, i + n).join(" ")));
  return Uint32Array.from(out).sort();
}

/** Jaccard similarity of two sorted shingle sets. */
export function jaccard(a: Uint32Array, b: Uint32Array): number {
  let i = 0;
  let j = 0;
  let inter = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      inter++;
      i++;
      j++;
    } else if (a[i] < b[j]) i++;
    else j++;
  }
  const uni = a.length + b.length - inter;
  return uni ? inter / uni : 0;
}

const SEEDS: number[] = (() => {
  const rng = makeRng(1997);
  return Array.from({ length: 256 }, () => Math.floor(rng.next() * 4294967296) >>> 0);
})();

/** k independent hash functions; for each, the minimum over the document's shingles. Two documents' minima agree with probability equal to their Jaccard similarity. */
export function signature(sh: Uint32Array, k: number): Uint32Array {
  const sig = new Uint32Array(k).fill(0xffffffff);
  for (const x of sh) {
    for (let i = 0; i < k; i++) {
      const v = mix(x, SEEDS[i]);
      if (v < sig[i]) sig[i] = v;
    }
  }
  return sig;
}

/** Fraction of the k minima two signatures share. */
export function estimate(a: Uint32Array, b: Uint32Array): number {
  let e = 0;
  for (let q = 0; q < a.length; q++) if (a[q] === b[q]) e++;
  return e / a.length;
}

/** Bands x rows for k hashes whose S-curve step, (1/b)^(1/r), is nearest the target threshold. */
export function bandsFor(k: number, thr: number): { b: number; r: number; at: number } {
  let best: { b: number; r: number; at: number } | null = null;
  for (let r = 1; r <= k; r++) {
    if (k % r) continue;
    const b = k / r;
    const at = (1 / b) ** (1 / r);
    if (!best || Math.abs(at - thr) < Math.abs(best.at - thr)) best = { b, r, at };
  }
  return best as { b: number; r: number; at: number };
}

/** Probability that two documents with similarity J share at least one of b bands of r rows. */
export const candidateProbability = (J: number, b: number, r: number): number => 1 - (1 - J ** r) ** b;

// ---------------------------------------------------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------------------------------------------------

export const STAGES = [
  { key: "extract", name: "extract text", what: "strip menus; drop pages < 20 words" },
  { key: "lang", name: "language ID", what: "keep ≥ 60% English words" },
  { key: "heur", name: "heuristic filters", what: "≥ 40 words, few symbols, no repetition" },
  { key: "clf", name: "quality classifier", what: "logistic score ≥ 0.5" },
  { key: "safe", name: "toxicity and PII", what: "drop toxic; mask emails, phones" },
  { key: "exact", name: "exact dedup", what: "hash of the whole text" },
  { key: "near", name: "near dedup", what: "MinHash + LSH, 3-word shingles" },
  { key: "decon", name: "decontaminate", what: "8-gram overlap with the test set" },
] as const;

export type StageKey = (typeof STAGES)[number]["key"];
export type PipelineSettings = Record<StageKey, boolean> & { thr: number; k: number };
export const DEFAULT_SETTINGS: PipelineSettings = { extract: true, lang: true, heur: true, clf: true, safe: true, exact: true, near: true, decon: true, thr: 0.7, k: 128 };

export type Count = { name: string; what?: string; docs: number; words: number; on: boolean };
export type NearInfo = {
  pts: [number, number, boolean][];
  truePairs: number;
  found: number;
  agree: number;
  bands: { b: number; r: number; at: number };
  drop: Set<number>;
  pairs: number;
};
export type PipelineResult = { counts: Count[]; masked: number; near: NearInfo | null; kept: number };

type Work = { id: number; words: string[] };

export function nearDedup(docs: readonly Work[], thr: number, k: number): NearInfo {
  const sh = docs.map((d) => shingles(d.words));
  const sig = sh.map((x) => signature(x, k));
  const bands = bandsFor(k, thr);
  // LSH: two documents are a candidate pair if any one band of r rows matches exactly
  const cand = new Set<number>();
  for (let b = 0; b < bands.b; b++) {
    const buckets = new Map<string, number[]>();
    docs.forEach((_, i) => {
      let key = "";
      for (let q = 0; q < bands.r; q++) key += sig[i][b * bands.r + q].toString(36) + ".";
      const arr = buckets.get(key);
      if (arr) arr.push(i);
      else buckets.set(key, [i]);
    });
    for (const arr of buckets.values()) for (let x = 0; x < arr.length; x++) for (let y = x + 1; y < arr.length; y++) cand.add(arr[x] * 4096 + arr[y]);
  }
  const pts: [number, number, boolean][] = [];
  let truePairs = 0;
  let found = 0;
  let agree = 0;
  const parent = docs.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < docs.length; i++) {
    for (let j = i + 1; j < docs.length; j++) {
      const J = jaccard(sh[i], sh[j]);
      const isCand = cand.has(i * 4096 + j);
      const E = isCand || J > 0.02 ? estimate(sig[i], sig[j]) : 0;
      const flagged = isCand && E >= thr;
      if (J >= thr) truePairs++;
      if (flagged) {
        found++;
        if (J >= thr) agree++;
        parent[root(j)] = root(i);
      }
      if (J > 0.02 || E > 0.02) pts.push([J, E, flagged]);
    }
  }
  const drop = new Set<number>();
  const keep = new Set<number>();
  docs.forEach((d, i) => {
    const rt = root(i);
    if (keep.has(rt)) drop.add(d.id);
    else keep.add(rt);
  });
  return { pts, truePairs, found, agree, bands, drop, pairs: (docs.length * (docs.length - 1)) / 2 };
}

/** Run the stages that are switched on, in order. The near-duplicate scatter is computed even when its stage is off (it only decides whether pages are dropped). */
export function runPipeline(crawl: Crawl, s: PipelineSettings): PipelineResult {
  let docs: Work[] = crawl.docs.map((d) => ({ id: d.id, words: d.raw.slice() }));
  const totalWords = (ds: readonly Work[]) => ds.reduce((p, d) => p + d.words.length, 0);
  const counts: Count[] = [{ name: "raw crawl (WARC)", docs: docs.length, words: totalWords(docs), on: true }];
  let masked = 0;
  let near: NearInfo | null = null;
  const benchGrams = new Set<string>();
  for (const b of crawl.bench) for (let i = 0; i + 8 <= b.length; i++) benchGrams.add(b.slice(i, i + 8).join(" "));
  for (const st of STAGES) {
    const on = s[st.key];
    if (on) {
      if (st.key === "extract") docs = docs.map((d) => ({ ...d, words: d.words.filter((w) => !BOIL_SET.has(w)) })).filter((d) => d.words.length >= 20);
      if (st.key === "lang") docs = docs.filter((d) => d.words.filter((w) => EN_SET.has(w)).length / d.words.length >= 0.6);
      if (st.key === "heur")
        docs = docs.filter((d) => {
          const n = d.words.length;
          if (n < 40) return false;
          if (d.words.filter((w) => SYM_SET.has(w)).length / n >= 0.1) return false;
          const tally = new Map<string, number>();
          for (const w of d.words) tally.set(w, (tally.get(w) ?? 0) + 1);
          return Math.max(...tally.values()) / n < 0.15;
        });
      if (st.key === "clf")
        docs = docs.filter((d) => {
          const hq = d.words.filter((w) => HQ_SET.has(w)).length / d.words.length;
          return 1 / (1 + Math.exp(-14 * (hq - 0.8))) >= 0.5;
        });
      if (st.key === "safe")
        docs = docs
          .filter((d) => d.words.filter((w) => TOX_SET.has(w)).length / d.words.length < 0.01)
          .map((d) => ({
            ...d,
            words: d.words.map((x) => {
              if (x !== "EMAIL" && x !== "PHONE") return x;
              masked++;
              return "[" + x.toLowerCase() + "]";
            }),
          }));
      if (st.key === "exact") {
        const seen = new Set<string>();
        docs = docs.filter((d) => {
          const key = d.words.join(" ");
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      if (st.key === "decon")
        docs = docs.filter((d) => {
          for (let i = 0; i + 8 <= d.words.length; i++) if (benchGrams.has(d.words.slice(i, i + 8).join(" "))) return false;
          return true;
        });
    }
    if (st.key === "near") {
      near = nearDedup(docs, s.thr, s.k);
      if (on) {
        const info = near;
        docs = docs.filter((d) => !info.drop.has(d.id));
      }
    }
    counts.push({ name: st.name, what: st.what, docs: docs.length, words: totalWords(docs), on });
  }
  return { counts, masked, near, kept: docs.length };
}

/** The pairs the lesson's prose is about, at the figure's defaults (threshold 0.70, 128 hashes), with text extraction on and off. */
export function nearPairsWithAndWithoutExtraction(crawl: Crawl = makeCrawl()): { withExtraction: { truePairs: number; flagged: number }; withoutExtraction: { truePairs: number; flagged: number } } {
  const run = (extract: boolean) => {
    const near = runPipeline(crawl, { ...DEFAULT_SETTINGS, extract }).near;
    return { truePairs: near?.truePairs ?? 0, flagged: near?.found ?? 0 };
  };
  return { withExtraction: run(true), withoutExtraction: run(false) };
}

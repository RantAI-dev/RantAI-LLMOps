/**
 * Byte-pair encoding on characters, trained on the course's own corpus. Each word is cut into characters, the first one
 * carrying a start-of-word mark, and the most frequent adjacent pair is glued into a new symbol again and again.
 * (Real tokenizers start from bytes so that any string can be encoded; here a character the training text never contained
 * is simply kept as a piece of its own and flagged unknown.)
 */

export const START = "▁";

export type Merge = { a: string; b: string; merged: string; count: number };
export type Bpe = { base: string[]; merges: Merge[]; vocab: string[] };

const symbolsOf = (word: string): string[] => [...word].map((ch, i) => (i === 0 ? START + ch : ch));

/** Frequency of each distinct word in `text`. */
export function wordCounts(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of text.split(/\s+/).filter(Boolean)) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

function mergeInto(seq: string[], a: string, b: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < seq.length; i++) {
    if (i + 1 < seq.length && seq[i] === a && seq[i + 1] === b) {
      out.push(a + b);
      i++;
    } else out.push(seq[i]);
  }
  return out;
}

/** Learns at most `maxMerges` merges; stops early when every word is a single symbol. Ties go to the pair seen first. */
export function trainBpe(text: string, maxMerges: number): Bpe {
  const words = [...wordCounts(text)].map(([w, n]) => ({ seq: symbolsOf(w), n }));
  const base = [...new Set(words.flatMap((w) => w.seq))].sort();
  const merges: Merge[] = [];
  while (merges.length < maxMerges) {
    const pairs = new Map<string, { a: string; b: string; n: number }>();
    for (const { seq, n } of words)
      for (let i = 0; i + 1 < seq.length; i++) {
        const key = `${seq[i]}\u0000${seq[i + 1]}`;
        const e = pairs.get(key);
        if (e) e.n += n;
        else pairs.set(key, { a: seq[i], b: seq[i + 1], n });
      }
    let best: { a: string; b: string; n: number } | null = null;
    for (const e of pairs.values()) if (!best || e.n > best.n) best = e;
    if (!best) break;
    merges.push({ a: best.a, b: best.b, merged: best.a + best.b, count: best.n });
    for (const w of words) w.seq = mergeInto(w.seq, best.a, best.b);
  }
  return { base, merges, vocab: [...base, ...merges.map((m) => m.merged)] };
}

/** Every state of one word while the learned merges are applied in order: `steps[0]` is the characters, then one entry per merge that changed it. */
export function encodeTrace(bpe: Bpe, word: string): { steps: string[][]; applied: number[]; tokens: string[] } {
  let seq = symbolsOf(word);
  const steps = [seq];
  const applied: number[] = [];
  bpe.merges.forEach((m, k) => {
    const next = mergeInto(seq, m.a, m.b);
    if (next.length !== seq.length) {
      seq = next;
      steps.push(seq);
      applied.push(k);
    }
  });
  return { steps, applied, tokens: seq };
}

/** The pieces of a whole text, one word at a time, in order. */
export function encode(bpe: Bpe, text: string): string[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((w) => encodeTrace(bpe, w).tokens);
}

/** The id of a piece, or -1 when the vocabulary does not contain it (a character the training text never had). */
export function idOf(bpe: Bpe, piece: string): number {
  return bpe.vocab.indexOf(piece);
}

/** A piece as it is shown: the start-of-word mark becomes a visible space symbol. */
export const show = (piece: string): string => piece.replace(new RegExp(START, "g"), "␣");

/** Number of pieces in an encoding of `text`, against one piece per character. */
export function compression(bpe: Bpe, text: string): { characters: number; pieces: number; ratio: number } {
  const characters = [...text.replace(/\s+/g, "")].length;
  const pieces = encode(bpe, text).length;
  return { characters, pieces, ratio: pieces ? characters / pieces : 1 };
}

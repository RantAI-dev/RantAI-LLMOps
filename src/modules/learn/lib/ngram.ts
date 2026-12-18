/** Next-word counting: the model that answers "what came after this context last time?" with the proportions it recorded. */

export type NgramModel = {
  /** Number of words of context. */
  k: number;
  /** context (words joined by a space) to the counts of what followed it. */
  table: Map<string, Map<string, number>>;
};

export function buildNgram(words: string[], k: number): NgramModel {
  const table = new Map<string, Map<string, number>>();
  for (let i = k; i < words.length; i++) {
    const ctx = words.slice(i - k, i).join(" ");
    let row = table.get(ctx);
    if (!row) table.set(ctx, (row = new Map()));
    row.set(words[i], (row.get(words[i]) ?? 0) + 1);
  }
  return { table, k };
}

export type Continuation = { word: string; count: number; p: number };

/** What followed `context` (its last k words are used), most frequent first; null when that context never occurred. */
export function continuations(model: NgramModel, context: string[]): { total: number; rows: Continuation[] } | null {
  if (context.length < model.k) return null;
  const row = model.table.get(context.slice(context.length - model.k).join(" "));
  if (!row) return null;
  const total = [...row.values()].reduce((a, b) => a + b, 0);
  const rows = [...row].map(([word, count]) => ({ word, count, p: count / total })).sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : 1));
  return { total, rows };
}

/** Share of the positions in `held` whose k-word context never occurred in the model's training text. */
export function unseenShare(model: NgramModel, held: string[]): number {
  let unseen = 0;
  let n = 0;
  for (let i = model.k; i < held.length; i++, n++) if (!model.table.has(held.slice(i - model.k, i).join(" "))) unseen++;
  return n ? unseen / n : 0;
}

/** Perplexity of the model on `held`, with add-alpha smoothing so that an unseen continuation costs something finite. */
export function perplexity(model: NgramModel, held: string[], vocabSize: number, alpha = 0.1): number {
  let sum = 0;
  let n = 0;
  for (let i = model.k; i < held.length; i++, n++) {
    const row = model.table.get(held.slice(i - model.k, i).join(" "));
    const total = row ? [...row.values()].reduce((a, b) => a + b, 0) : 0;
    const c = row?.get(held[i]) ?? 0;
    sum += Math.log((c + alpha) / (total + alpha * vocabSize));
  }
  return Math.exp(-sum / Math.max(1, n));
}

export const distinctContexts = (model: NgramModel): number => model.table.size;

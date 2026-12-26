"use client";

import { useDeferredValue, useMemo, useState } from "react";

import { Seg, Select, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { RAG_QUERIES, meanRecall, ragChunks, ragRank, recallAt, wordCount, type Method } from "@/modules/learn/lib/bm25";

const METHODS: { id: Method; name: string; bar: string; text: string }[] = [
  { id: "bm25", name: "BM25", bar: "bg-warning", text: "text-warning" },
  { id: "dense", name: "dense", bar: "bg-info", text: "text-info" },
  { id: "hybrid", name: "hybrid", bar: "bg-purple", text: "text-purple" },
];

/** Twenty sentences, three ways to rank them: BM25, a toy dense encoder and a hybrid (lesson P3). */
export default function P3Rag() {
  const [qi, setQi] = useState("0");
  const [own, setOwn] = useState(RAG_QUERIES[0].q);
  const [method, setMethod] = useState<Method>("hybrid");
  const [size, setSize] = useState<"1" | "2" | "4">("1");
  const [k, setK] = useState(3);
  const [alpha, setAlpha] = useState(0.5);
  const dOwn = useDeferredValue(own);
  const trimmed = dOwn.trim();
  const Q = useMemo(
    () => RAG_QUERIES.find((x) => x.q === trimmed) ?? (trimmed ? { q: trimmed, gold: null } : RAG_QUERIES[Number(qi)]),
    [trimmed, qi],
  );
  const chunks = useMemo(() => ragChunks(Number(size)), [size]);
  const r = useMemo(() => ragRank(chunks, Q.q, method, alpha), [chunks, Q.q, method, alpha]);
  const gold = new Set(Q.gold ?? []);
  const nRows = Math.min(6, chunks.length);
  const maxS = Math.max(1e-9, ...r.order.slice(0, nRows).map((i) => r.score[i]));
  const top = chunks[r.order[0]];
  const recall = useMemo(
    () =>
      METHODS.map((mt) => {
        const rr = mt.id === method ? r : ragRank(chunks, Q.q, mt.id, alpha);
        return { ...mt, q: recallAt(chunks, rr.order, Q.gold, k), mean: meanRecall(chunks, mt.id, k, alpha) };
      }),
    [chunks, Q, method, alpha, k, r],
  );
  const handed = r.order.slice(0, k).reduce((sum, i) => sum + wordCount(chunks[i].text), 0);
  return (
    <FigureFrame
      id="p3-rag"
      title="Twenty sentences, three ways to rank them"
      tag="Computed live"
      caption="A built-in corpus of five short documents, chunked into groups of sentences. **BM25** scores exact term overlap, weighted by rarity; the **dense** score is the cosine between two vectors; **hybrid** mixes the two after scaling each to [0, 1]. A green tick marks a chunk that holds the answer; **recall@k** is the share of answer sentences inside the top k."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Select
            label="example query"
            value={qi}
            onChange={(v) => {
              setQi(v);
              setOwn(RAG_QUERIES[Number(v)].q);
            }}
            options={RAG_QUERIES.map((x, i) => ({ id: String(i), label: x.q }))}
            labelWidth="w-36"
          />
          <label className="flex items-center gap-2 text-[13px]">
            <span className="w-36 shrink-0 text-ink-soft">query (edit it)</span>
            <input
              type="text"
              value={own}
              onChange={(e) => setOwn(e.target.value)}
              placeholder="type a question"
              aria-label="query (edit it)"
              data-testid="p3-query"
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-ink"
            />
          </label>
          <Seg label="ranking" value={method} onChange={setMethod} options={METHODS.map((m) => ({ id: m.id, label: m.name }))} labelWidth="w-36" />
          <Seg label="sentences per chunk" value={size} onChange={setSize} options={(["1", "2", "4"] as const).map((v) => ({ id: v, label: v }))} labelWidth="w-36" />
          <Slider label="top k" value={k} min={1} max={5} step={1} digits={0} onChange={setK} labelWidth="w-36" />
          <Slider label="hybrid weight on BM25" value={alpha} min={0} max={1} step={0.05} onChange={setAlpha} labelWidth="w-36" />
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div>
            <p className="mb-2 text-[12px] font-semibold text-primary" data-testid="p3-title">{`“${Q.q}”`}</p>
            <ol className="space-y-0" data-testid="p3-list">
              {r.order.slice(0, nRows).map((ci, i) => {
                const ch = chunks[ci];
                const isGold = ch.ids.some((id) => gold.has(id));
                return (
                  <li key={ci} data-chunk={ch.ids.join(",")} className={`border-b border-hairline py-1.5 ${i === k - 1 && k < nRows ? "border-b-2 border-dashed border-ink-soft" : ""} ${i < k ? "" : "opacity-55"}`}>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="w-4 text-center font-mono font-bold text-ink">{i + 1}</span>
                      <span className="rounded-full bg-purple px-2 py-0.5 text-[10px] font-semibold text-background">{ch.doc}</span>
                      <span className="h-2.5 w-24 rounded-sm bg-surface-2">
                        <span className={`block h-2.5 rounded-sm ${METHODS.find((m) => m.id === method)?.bar}`} style={{ width: `${Math.max(1, (100 * r.score[ci]) / maxS)}%` }} />
                      </span>
                      <span className="font-mono text-ink-soft">{r.score[ci].toFixed(3)}</span>
                      {gold.size && isGold ? <span className="ml-auto font-semibold text-success">✓ holds the answer</span> : null}
                    </div>
                    <p className="mt-0.5 pl-6 text-[11.5px] text-ink">{ch.text}</p>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="space-y-3 text-[12px]">
            <div>
              <p className="mb-1 text-[11px] font-semibold text-ink">BM25, term by term</p>
              <table className="w-full text-[11px]" data-testid="p3-terms">
                <thead>
                  <tr className="text-ink-soft">
                    <th className="text-left font-normal">term</th>
                    <th className="font-normal">df</th>
                    <th className="font-normal">idf</th>
                    <th className="font-normal">tf in #1</th>
                  </tr>
                </thead>
                <tbody>
                  {r.bm.terms.slice(0, 6).map((tm) => (
                    <tr key={tm.t} className="font-mono">
                      <td>{tm.t}</td>
                      <td className="text-center">{tm.df}</td>
                      <td className={`text-center ${tm.df ? "" : "text-ink-soft"}`}>{tm.idf.toFixed(2)}</td>
                      <td className="text-center">{top.toks.filter((x) => x === tm.t).length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {r.bm.terms.length === 0 ? <p className="text-[11px] text-ink-soft">no content words in the query</p> : null}
              <p className="mt-1 text-[10px] text-ink-soft">{`${r.bm.N} chunks · mean length ${r.bm.avgdl.toFixed(1)} terms`}</p>
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold text-ink">{`recall@${k}`}</p>
              <table className="w-full text-[11px]" data-testid="p3-recall">
                <thead>
                  <tr className="text-ink-soft">
                    <th />
                    <th className="text-right font-normal">this query</th>
                    <th className="text-right font-normal">{`mean of ${RAG_QUERIES.length}`}</th>
                  </tr>
                </thead>
                <tbody>
                  {recall.map((mt) => (
                    <tr key={mt.id} className="font-mono">
                      <td className={`font-sans ${mt.id === method ? "font-bold" : ""} text-ink`}>{mt.name}</td>
                      <td className="text-right text-ink">{mt.q == null ? "–" : `${(100 * mt.q).toFixed(0)} %`}</td>
                      <td className={`text-right font-bold ${mt.text}`}>{`${(100 * mt.mean).toFixed(0)} %`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-ink-soft">words handed to the model</span>
              <span className="font-mono font-semibold text-ink">{`${handed} ≈ ${Math.round(handed * 1.3)} tokens`}</span>
            </div>
            <p className="text-[10.5px] text-ink-soft">
              {Q.gold == null
                ? "Your own query has no answer key, so its recall is blank; the ranking is still real."
                : `The dashed line marks the top ${k}: those chunks are what the model is handed. Bigger chunks raise recall at a fixed k and hand it more words to read.`}
            </p>
            <p className="text-[10.5px] text-ink-faint">The dense encoder here is a toy: hashed character trigrams plus a twelve-entry synonym table that stands in for what a trained encoder learns. A real system uses a trained embedding model.</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

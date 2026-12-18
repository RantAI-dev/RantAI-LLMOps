"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CORPORA, makeCorpus } from "@/modules/learn/lib/corpus";
import { compression, show, trainBpe } from "@/modules/learn/lib/bpe";

const SAMPLE = "mira is painting the old bridge .";
const MAX = 160;
const ROWS = 14;

/** The first merges of byte-pair encoding, one at a time, with how many times each pair occurred and what it does to a sentence. */
export default function B1Merge() {
  const bpe = useMemo(() => trainBpe(makeCorpus(CORPORA.bpe.seed, CORPORA.bpe.sentences), MAX), []);
  const [n, setN] = useState(6);
  const first = Math.max(0, n - ROWS);
  const shown = bpe.merges.slice(first, n);
  const peak = bpe.merges[0].count;
  const sub = { ...bpe, merges: bpe.merges.slice(0, n) };
  const c = compression(sub, SAMPLE);
  return (
    <FigureFrame
      id="b1-merge"
      title="Byte-pair encoding, learning its own vocabulary"
      tag="Computed live"
      caption="Start from single characters and repeatedly glue together the adjacent pair that occurs most often in the training text. Each row is one merge, with the number of times that pair occurred when it was chosen. The first merges build common words and endings, and the list scrolls on to the last of this tokenizer's 160 merges (the same 160 that the two other figures use); a real tokenizer goes on for tens of thousands. The count under the list shows what the merges so far do to one sentence. Spaces are not counted as pieces here, because a space is stored as a mark on the front of the word that follows it."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        <ol className="space-y-1" data-testid="merge-list" aria-label="Merges learned so far">
          {shown.length === 0 ? <li className="text-[13px] text-ink-soft">Nothing merged yet: every character is its own piece.</li> : null}
          {shown.map((m, i) => {
            const k = first + i;
            return (
              <li key={k} className="grid grid-cols-[34px_minmax(0,1fr)_70px] items-center gap-2 text-[12px]" aria-current={k === n - 1 ? "step" : undefined}>
                <span className="font-mono text-ink-soft">#{k + 1}</span>
                <span className="flex min-w-0 items-center gap-1.5 font-mono">
                  <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-ink">{show(m.a)}</span>
                  <span className="text-ink-soft">+</span>
                  <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-ink">{show(m.b)}</span>
                  <span className="text-ink-soft">→</span>
                  <span className={"rounded border px-1.5 py-0.5 font-semibold text-ink " + (k === n - 1 ? "border-ink bg-primary-soft" : "border-border bg-primary-soft")}>{show(m.merged)}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 rounded-full bg-purple" style={{ width: `${Math.max(4, (m.count / peak) * 40)}px` }} />
                  <span className="font-mono text-ink">{m.count}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <div className="space-y-3">
          <Slider label="merges" value={n} min={0} max={MAX} step={1} digits={0} onChange={setN} labelWidth="w-14" />
          <div className="flex flex-wrap gap-1.5">
            <FigButton onClick={() => setN((v) => Math.max(0, v - 1))}>Back</FigButton>
            <FigButton onClick={() => setN((v) => Math.min(MAX, v + 1))}>Next merge</FigButton>
            <FigButton onClick={() => setN(0)}>Reset</FigButton>
          </div>
          <p className="rounded-md bg-surface-2 px-3 py-2 text-[12px] leading-5 text-ink" aria-live="polite" data-testid="merge-readout">
            After {n} {n === 1 ? "merge" : "merges"} the vocabulary holds {bpe.base.length + n} pieces: {bpe.base.length} characters plus {n} glued pairs. {n === 0 ? `“${SAMPLE}” is ${c.pieces} pieces, one for each of its ${c.characters} characters (not counting spaces).` : `“${SAMPLE}” takes ${c.pieces} pieces instead of its ${c.characters} characters (not counting spaces).`}
          </p>
        </div>
      </div>
    </FigureFrame>
  );
}

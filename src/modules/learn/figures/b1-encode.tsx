"use client";

import { useMemo, useState } from "react";

import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CORPORA, makeCorpus } from "@/modules/learn/lib/corpus";
import { encodeTrace, idOf, show, trainBpe } from "@/modules/learn/lib/bpe";

/** One word encoded by applying the learned merges in the order they were learned, with every intermediate state shown. */
export default function B1Encode() {
  const bpe = useMemo(() => trainBpe(makeCorpus(CORPORA.bpe.seed, CORPORA.bpe.sentences), 160), []);
  const [word, setWord] = useState("librarian");
  const parts = word.trim().split(/\s+/).filter(Boolean);
  const w = parts[0] ?? "";
  const trace = encodeTrace(bpe, w || "a");
  const ids = trace.tokens.map((t) => idOf(bpe, t));
  return (
    <FigureFrame
      id="b1-encode"
      title="Encoding one word with the merges it learned"
      tag="Computed live"
      caption="A word is encoded by applying the learned merges in the order in which they were learned, for as long as any of them fits. What is left is the sequence of pieces the model actually sees, and the reason a rare word costs more pieces than a common one. The piece in each row that the latest merge created is highlighted. It encodes one word at a time, and a symbol the training text never contained stays a piece of its own, with a dashed border, as in the first figure. The merge numbers go up to 160, the whole list of the previous figure."
    >
      <label className="mb-3 flex items-center gap-2 text-[13px]">
        <span className="w-20 shrink-0 text-ink-soft">Word</span>
        <input
          type="text"
          value={word}
          onChange={(e) => setWord(e.target.value)}
          aria-label="Word"
          className="h-8 w-56 rounded-md border border-input bg-background px-2 text-[13px] text-ink"
        />
      </label>
      {parts.length > 1 ? (
        <p className="mb-2 text-[12px] text-ink-soft" data-testid="encode-note">
          This figure encodes one word at a time, so only “{w}” is shown; the rest ({parts.slice(1).join(" ")}) is ignored.
        </p>
      ) : null}
      <ol className="space-y-1.5" data-testid="encode-trace">
        {trace.steps.map((step, i) => {
          const created = i === 0 ? null : bpe.merges[trace.applied[i - 1]].merged;
          return (
            <li key={i} className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 text-[12px]">
              <span className="text-ink-soft">{i === 0 ? "characters" : `merge #${trace.applied[i - 1] + 1}`}</span>
              <span className="flex flex-wrap gap-1">
                {step.map((p, j) => (
                  <span key={j} className={"rounded border px-1.5 py-0.5 font-mono text-[12px] text-ink " + (idOf(bpe, p) < 0 ? "border-dashed border-warning bg-background" : p === created ? "border-ink bg-primary-soft font-semibold" : "border-border bg-surface-2")}>
                    {show(p)}
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] text-ink" aria-live="polite" data-testid="encode-result">
        {trace.tokens.length} {trace.tokens.length === 1 ? "piece" : "pieces"} · ids {ids.map((v) => (v < 0 ? "unknown" : v)).join(", ")}
      </p>
    </FigureFrame>
  );
}

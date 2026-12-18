"use client";

import { useMemo, useState } from "react";

import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CORPORA, makeCorpus } from "@/modules/learn/lib/corpus";
import { encode, idOf, show, trainBpe } from "@/modules/learn/lib/bpe";

const CAP = 60;

function Row({ name, pieces, unit, flag, id }: { name: string; pieces: string[]; unit: string; flag?: (p: string) => boolean; id: string }) {
  return (
    <div className="grid gap-x-3 gap-y-1 sm:grid-cols-[120px_minmax(0,1fr)_76px]" data-testid={`split-row-${id}`}>
      <div className="text-[12px] font-medium text-ink-soft">{name}</div>
      <div className="flex flex-wrap gap-1">
        {pieces.slice(0, CAP).map((p, i) => (
          <span
            key={i}
            title={flag?.(p) ? "Not in the vocabulary: the training text never contained this symbol" : undefined}
            className={
              "rounded border px-1.5 py-0.5 font-mono text-[12px] text-ink " +
              (flag?.(p) ? "border-dashed border-warning bg-background" : i % 2 ? "border-border bg-surface-2" : "border-border bg-primary-soft")
            }
          >
            {p}
          </span>
        ))}
        {pieces.length > CAP ? <span className="px-1 text-[12px] text-ink-soft">… and {pieces.length - CAP} more</span> : null}
      </div>
      <div className="font-mono text-[12px] text-ink" data-testid={`split-count-${id}`}>
        {pieces.length} {pieces.length === 1 ? unit : unit + "s"}
      </div>
    </div>
  );
}

/** The same text cut three ways: characters, words, and the sub-words a byte-pair encoder learned from the course's own corpus. */
export default function B1Split() {
  const [text, setText] = useState("mira is painting the old bridge .");
  const bpe = useMemo(() => trainBpe(makeCorpus(CORPORA.bpe.seed, CORPORA.bpe.sentences), 160), []);
  const chars = [...text].map((c) => (c === " " ? "␣" : c));
  const words = text.split(/\s+/).filter(Boolean);
  const pieces = encode(bpe, text);
  return (
    <FigureFrame
      id="b1-split"
      title="Three ways to cut up a sentence"
      tag="Computed live"
      caption="Type anything. Characters are very fine, so sequences get long and the model has to learn spelling first. Words are coarse: a word that was never seen has no entry at all. The sub-words in the bottom row come from a tokenizer that was trained, when this page opened, on 500 sentences of the course's own toy text, so it knows this text's endings and common words and little else. A space is written ␣. In the characters row it is a piece of its own, which is why that row counts more pieces than the merge figure does; in the sub-words row it is part of the front of the word that follows it. This toy tokenizer starts from characters, so a symbol its text never contained (a character, or a character at the start of a word) has no piece and is outlined with a dashed border; a real byte-level tokenizer has no such gap, because every byte is in its vocabulary."
    >
      <label className="mb-3 flex items-center gap-2 text-[13px]">
        <span className="w-20 shrink-0 text-ink-soft">Your text</span>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Your text"
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-ink"
        />
      </label>
      <div className="space-y-2.5">
        <Row id="characters" name="characters" pieces={chars} unit="piece" />
        <Row id="words" name="words" pieces={words} unit="piece" />
        <Row id="pieces" name="sub-words (learned)" pieces={pieces.map(show)} unit="piece" flag={(p) => idOf(bpe, p.replace(/␣/g, "▁")) < 0} />
      </div>
    </FigureFrame>
  );
}

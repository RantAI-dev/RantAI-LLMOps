"use client";

import { useMemo, useState } from "react";

import { FigButton } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CORPORA, makeCorpus, tokenize } from "@/modules/learn/lib/corpus";
import { buildNgram, continuations, distinctContexts, perplexity, unseenShare } from "@/modules/learn/lib/ngram";

const PRESETS = ["mira reads the", "the capital of", "tomas is baking", "oslo reads the"];

/** Next-word counting on the course's own corpus, with 1, 2 or 3 words of context, and what happens to a context never seen. */
export default function B3Ngram() {
  const { models, held, vocab, stats } = useMemo(() => {
    const train = tokenize(makeCorpus(CORPORA.ngram.seed, CORPORA.ngram.sentences));
    const held = tokenize(makeCorpus(CORPORA.held.seed, CORPORA.held.sentences));
    const vocab = new Set(train).size;
    const models = [1, 2, 3].map((k) => buildNgram(train, k));
    const stats = models.map((m) => ({ contexts: distinctContexts(m), unseen: unseenShare(m, held), ppl: perplexity(m, held, vocab) }));
    return { models, held, vocab, stats };
  }, []);
  const [k, setK] = useState(2);
  const [ctx, setCtx] = useState("mira reads the");
  const words = ctx.trim().split(/\s+/).filter(Boolean);
  const model = models[k - 1];
  const result = words.length >= k ? continuations(model, words) : null;
  const used = words.slice(Math.max(0, words.length - k));
  const st = stats[k - 1];
  return (
    <FigureFrame
      id="b3-ngram"
      title="Counting, and where counting stops working"
      tag="Computed live"
      caption={`A model that counts answers "what came next, last time I saw this?" with the proportions it recorded. Here it has counted ${CORPORA.ngram.sentences} sentences of the course's toy text. Give it one word of context, two or three and compare: the answers get sharper, but more and more contexts have simply never occurred, and then the table has nothing to say. The figures at the bottom use ${CORPORA.held.sentences} other sentences it never saw.`}
    >
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Words of context">
        <span className="text-[13px] text-ink-soft">Context used</span>
        {[1, 2, 3].map((n) => (
          <FigButton key={n} pressed={k === n} onClick={() => setK(n)}>
            {n} {n === 1 ? "word" : "words"}
          </FigButton>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2 text-[13px]">
        <span className="w-20 shrink-0 text-ink-soft">Text so far</span>
        <input type="text" value={ctx} onChange={(e) => setCtx(e.target.value)} aria-label="Text so far" className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[13px] text-ink" />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Examples">
        <span className="text-[12px] text-ink-soft">Try</span>
        {PRESETS.map((p) => (
          <FigButton key={p} pressed={ctx === p} onClick={() => setCtx(p)}>
            {p}
          </FigButton>
        ))}
      </div>
      <div className="mt-3 min-h-[148px] rounded-md bg-surface-2 px-3 py-3" aria-live="polite" data-testid="ngram-result">
        {words.length < k ? (
          <p className="text-[13px] text-ink-soft">Type at least {k} {k === 1 ? "word" : "words"} for this setting.</p>
        ) : result ? (
          <>
            <p className="mb-2 text-[13px] text-ink">
              After “<span className="font-mono">{used.join(" ")}</span>” the text continued {result.total} {result.total === 1 ? "time" : "times"}:
            </p>
            <ul className="space-y-1">
              {result.rows.slice(0, 6).map((r) => (
                <li key={r.word} className="grid grid-cols-[96px_minmax(0,1fr)_88px] items-center gap-2 text-[12px]">
                  <span className="font-mono text-ink">{r.word}</span>
                  <span className="h-2 rounded-full bg-border">
                    <span className="block h-2 rounded-full bg-info" style={{ width: `${r.p * 100}%` }} />
                  </span>
                  <span className="font-mono text-ink-soft">
                    {r.count} · {(r.p * 100).toFixed(0)} %
                  </span>
                </li>
              ))}
            </ul>
            {result.rows.length > 6 ? (
              <p className="mt-1.5 text-[12px] text-ink-soft">
                … and {result.rows.length - 6} more {result.rows.length - 6 === 1 ? "continuation" : "continuations"}, each seen less often, so the percentages above do not add up to 100 %.
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-[13px] text-ink" data-testid="ngram-unseen">
            “<span className="font-mono">{used.join(" ")}</span>” never occurred in the {CORPORA.ngram.sentences} counted sentences, so there is nothing to answer with. A model that only counts is stuck here, however sensible the sentence is.
          </p>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-5 text-ink-soft" data-testid="ngram-stats">
        With {k} {k === 1 ? "word" : "words"} of context the table holds {st.contexts} different contexts (from a vocabulary of {vocab} words). On {held.length.toLocaleString("en-US")} words of unseen text, {(st.unseen * 100).toFixed(1)} % of the contexts were never counted, and the perplexity (lower is better, and explained below; a little is added to every count so that nothing scores zero) is {st.ppl.toFixed(1)}.
      </p>
    </FigureFrame>
  );
}

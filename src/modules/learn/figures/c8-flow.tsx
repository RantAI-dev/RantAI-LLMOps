"use client";

import { useState } from "react";

import { FigButton, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, PRESET_SENTENCES, parseSentence, probsAt, runText, topWords, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";

const STAGES = [
  { name: "Words become ids", shape: "T numbers" },
  { name: "Look up embeddings", shape: "T × 32" },
  { name: "Block 1: attention", shape: "T × 32" },
  { name: "Block 1: MLP", shape: "T × 32" },
  { name: "Block 2: attention", shape: "T × 32" },
  { name: "Block 2: MLP", shape: "T × 32" },
  { name: "Final normalisation", shape: "T × 32" },
  { name: "Scores and probabilities", shape: "T × 44" },
] as const;

const NOTES = [
  "Each word is looked up in the 44-word list and becomes a whole number. Nothing is learned yet.",
  "Each id selects one row of the embedding matrix: a vector of 32 numbers per word. This is the start of the residual stream.",
  "Attention looks at the earlier words and adds what it found to every word's vector. This is the only step where words talk to each other.",
  "The MLP works on each word's vector alone and adds its result to the stream.",
  "A second round of attention, now reading vectors that already carry information from the first block.",
  "A second MLP, adding to the stream once more.",
  "The stream is rescaled to a standard size, with a learned gain per number, ready to be read.",
  "The same embedding matrix, used backwards, scores all 44 words against the vector; a softmax makes the scores probabilities. The last word's row is the prediction for what comes next.",
];

/** The whole trained micro model for one sentence, stage by stage, following the last word. */
export default function C8Flow() {
  const [text, setText] = useState(PRESET_SENTENCES[2].text);
  const [stage, setStage] = useState(0);
  const parsed = parseSentence(text);
  const words = parsed.ok ? parsed.words : [];
  const T = words.length;
  const tr = runText(text);
  const D = CFG.dim;
  const o = (T - 1) * D;
  const [l0, l1] = tr.layers;
  const streams: (Float64Array | null)[] = [null, tr.x0, l0.x1, l0.x2, l1.x1, l1.x2, tr.nf, null];
  const vec = streams[stage] ? Array.from(streams[stage]!.slice(o, o + D)) : null;
  const vmax = vec ? Math.max(1e-9, ...vec.map(Math.abs)) : 1;
  const probs = probsAt(tr, T - 1);
  const top = topWords(probs, 5);
  return (
    <FigureFrame
      id="c8-flow"
      title="Words in, a probability for every next word out"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="The whole trained model, on any sentence made of its 44 words, in the order the numbers flow: ids, embeddings, two blocks of attention plus MLP, a final normalisation and the read-out. Step through to see the shape at each stage and the 32 numbers carried by the last word, the one whose next word is being predicted."
    >
      <SentencePicker text={text} onChange={setText} />
      <ol className="mt-3 grid gap-1 sm:grid-cols-4" aria-label="Stages">
        {STAGES.map((s, i) => (
          <li key={s.name}>
            <button
              type="button"
              onClick={() => setStage(i)}
              aria-current={stage === i ? "step" : undefined}
              aria-label={`Stage ${i + 1}: ${s.name}`}
              className={`w-full rounded-md border px-2 py-1.5 text-left text-[12px] ${stage === i ? "border-ink bg-ink font-semibold text-background" : i < stage ? "border-border bg-surface-2 text-ink" : "border-border text-ink-soft hover:bg-surface-2"}`}
            >
              <span className="block">
                {i + 1}. {s.name}
              </span>
              <span className="block font-mono text-[10px] opacity-80">{s.shape}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex items-center gap-2">
        <FigButton onClick={() => setStage((s) => Math.max(0, s - 1))}>Back</FigButton>
        <FigButton onClick={() => setStage((s) => Math.min(STAGES.length - 1, s + 1))}>Next</FigButton>
        <span className="text-[12px] text-ink-soft">
          Stage {stage + 1} of {STAGES.length}
        </span>
      </div>
      <div className="mt-3 rounded-md bg-surface-2 px-3 py-3" aria-live="polite" data-testid="flow-panel">
        <p className="text-[13px] font-semibold text-ink">
          {stage + 1}. {STAGES[stage].name} <span className="font-mono text-[11px] font-normal text-ink-soft">{STAGES[stage].shape.replace("T", String(T))}</span>
        </p>
        <p className="mt-1 text-[13px] text-ink">{NOTES[stage]}</p>
        {stage === 0 ? (
          <p className="mt-2 flex flex-wrap gap-1.5 font-mono text-[12px]">
            {Array.from(tr.tokens).map((id, i) => (
              <span key={i} className="rounded-md border border-border bg-card px-1.5 py-0.5 text-ink">
                {word(id)} <span className="text-ink-soft">→ {id}</span>
              </span>
            ))}
          </p>
        ) : null}
        {vec ? (
          <div className="mt-2">
            <p className="mb-1 text-[12px] text-ink-soft">The 32 numbers of the last word, “{words[T - 1]}”, at this point (blue positive, red negative):</p>
            <div className="grid grid-cols-[repeat(32,minmax(0,1fr))] gap-px" data-testid="flow-vector">
              {vec.map((a, i) => (
                <div key={i} title={`number ${i + 1}: ${fmt(a, 2)}`} className="h-6" style={{ backgroundColor: `color-mix(in oklab, var(${a >= 0 ? "--info" : "--danger"}) ${Math.round((Math.abs(a) / vmax) * 100)}%, var(--card))` }} />
              ))}
            </div>
          </div>
        ) : null}
        {stage === 7 ? (
          <ul className="mt-2 space-y-1" data-testid="flow-top">
            {top.map((g) => (
              <li key={g.id} className="grid grid-cols-[84px_minmax(0,1fr)_48px] items-center gap-2 text-[12px]">
                <span className="font-mono text-ink">{word(g.id)}</span>
                <span className="h-2 rounded-full bg-border">
                  <span className="block h-2 rounded-full bg-info" style={{ width: `${g.p * 100}%` }} />
                </span>
                <span className="text-right font-mono text-ink">{fmt(g.p * 100, 1)} %</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </FigureFrame>
  );
}

"use client";

import { useState } from "react";

import { Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, PRESET_SENTENCES, parseSentence, runText, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";

/** The hidden activations of the MLP in one layer, per word: which of its 64 units respond to which words. */
export default function C6Mlp() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [layer, setLayer] = useState(1);
  const [pos, setPos] = useState(7);
  const parsed = parseSentence(text);
  const T = parsed.ok ? parsed.words.length : 0;
  const t = Math.min(pos, T - 1);
  const tr = runText(text);
  const F = CFG.ffn;
  const act = tr.layers[layer].act;
  let max = 1e-9;
  for (let i = 0; i < T * F; i++) max = Math.max(max, Math.abs(act[i]));
  const strong = (v: number) => Math.abs(v) >= 0.25 * max;
  const counts = Array.from({ length: T }, (_, q) => {
    let c = 0;
    for (let u = 0; u < F; u++) if (strong(act[q * F + u])) c++;
    return c;
  });
  const top = Array.from({ length: F }, (_, u) => ({ u, v: act[t * F + u] }))
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .slice(0, 5);
  return (
    <FigureFrame
      id="c6-mlp"
      title="What the MLP's hidden units do for each word"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Each row is a word, each column one of the layer's 64 hidden units. Blue cells are positive, red cells negative, and a deeper colour means a larger magnitude. Most units stay quiet for any one word and a few carry large values, so the layer works like a large bank of small switches rather than one smooth blur. Pick a word to list its strongest units."
    >
      <SentencePicker
        text={text}
        onChange={(t2) => {
          setText(t2);
          setPos((p) => Math.min(p, t2.split(/\s+/).length - 1));
        }}
      />
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Select label="Layer" value={String(layer) as "0" | "1"} options={[{ id: "0", label: "0 (first block)" }, { id: "1", label: "1 (second block)" }]} onChange={(v) => setLayer(Number(v))} labelWidth="w-12" />
        <Select label="Word" value={String(t)} options={Array.from({ length: T }, (_, i) => ({ id: String(i), label: `${i + 1}. ${word(tr.tokens[i])}` }))} onChange={(v) => setPos(Number(v))} labelWidth="w-12" />
      </div>
      <div className="mt-3 overflow-x-auto" data-testid="mlp-strip">
        <div className="inline-grid gap-px" style={{ gridTemplateColumns: `72px repeat(${F}, 8px) 40px` }}>
          {Array.from({ length: T }, (_, q) => (
            <Fragment2 key={q} q={q} F={F} label={word(tr.tokens[q])} selected={q === t} act={act} max={max} count={counts[q]} onPick={() => setPos(q)} />
          ))}
        </div>
      </div>
      <p className="mt-2 text-[12px] text-ink-soft">Right-hand column: how many of the {F} units are strong, meaning at least a quarter as large (in either direction) as the largest value anywhere in this grid, {fmt(max, 1)}.</p>
      <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="mlp-readout">
        “<span className="font-mono">{word(tr.tokens[t])}</span>” (word {t + 1}): {counts[t]} of {F} units are strong (at least {fmt(max / 4, 1)}). Strongest: {top.map((x) => `unit ${x.u} (${fmt(x.v, 2)})`).join(", ")}.
      </p>
    </FigureFrame>
  );
}

function Fragment2({ q, F, label, selected, act, max, count, onPick }: { q: number; F: number; label: string; selected: boolean; act: Float64Array; max: number; count: number; onPick: () => void }) {
  return (
    <>
      <button type="button" onClick={onPick} aria-pressed={selected} aria-label={`Word ${q + 1}, ${label}`} className={`h-5 truncate rounded-sm px-1 text-right text-[10px] leading-none ${selected ? "bg-ink font-semibold text-background" : "text-ink-soft hover:bg-surface-2"}`}>
        {q + 1}. {label}
      </button>
      {Array.from({ length: F }, (_, u) => {
        const v = act[q * F + u];
        const a = Math.min(100, Math.round((Math.abs(v) / max) * 100));
        return <div key={u} title={`unit ${u}: ${fmt(v, 2)}`} className="h-5" style={{ backgroundColor: `color-mix(in oklab, var(${v >= 0 ? "--info" : "--danger"}) ${a}%, var(--card))` }} />;
      })}
      <span className="pl-1 font-mono text-[10px] text-ink-soft">{count}</span>
    </>
  );
}

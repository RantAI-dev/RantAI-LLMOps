"use client";

import { useState } from "react";

import { FigButton, Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PRESET_SENTENCES, parseSentence, runText, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";

/** The full grid of attention weights for one head, the causal mask, one row at a time, and the same weights drawn as arrows. */
export default function C3Matrix() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [layer, setLayer] = useState(1);
  const [head, setHead] = useState(1);
  const [row, setRow] = useState(7);
  const [view, setView] = useState<"matrix" | "graph">("matrix");
  const parsed = parseSentence(text);
  const T = parsed.ok ? parsed.words.length : 0;
  const tr = runText(text);
  const att = tr.layers[layer].att;
  const r = Math.min(row, T - 1);
  const w = (q: number, k: number) => att[(head * T + q) * T + k];
  const rowW = Array.from({ length: r + 1 }, (_, k) => w(r, k));
  const sum = rowW.reduce((a, b) => a + b, 0);
  const best = rowW.indexOf(Math.max(...rowW));
  const cell = T <= 12 ? 36 : 26;

  return (
    <FigureFrame
      id="c3-matrix"
      title="The attention matrix and the causal mask"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Each row is one word asking, each column one word being looked at, and the shade is the weight. Every row adds up to 1. The blank upper triangle is the causal mask: a word may not look at words that come after it, so those cells are never computed. Click a row to read it out, or switch to the arrow view to see the same numbers as links between words."
    >
      <SentencePicker
        text={text}
        onChange={(t2) => {
          setText(t2);
          setRow((p) => Math.min(p, t2.split(/\s+/).length - 1));
        }}
      />
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Select label="Layer" value={String(layer) as "0" | "1"} options={[{ id: "0", label: "0 (first block)" }, { id: "1", label: "1 (second block)" }]} onChange={(v) => setLayer(Number(v))} labelWidth="w-12" />
        <Select label="Head" value={String(head) as "0"} options={[0, 1, 2, 3].map((h) => ({ id: String(h) as "0", label: `head ${h}` }))} onChange={(v) => setHead(Number(v))} labelWidth="w-12" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="View">
        <FigButton pressed={view === "matrix"} onClick={() => setView("matrix")}>
          Matrix
        </FigButton>
        <FigButton pressed={view === "graph"} onClick={() => setView("graph")}>
          Arrows
        </FigButton>
      </div>

      {view === "matrix" ? (
        <div className="mt-3 overflow-x-auto" data-testid="matrix-grid">
          <div className="inline-grid gap-px" style={{ gridTemplateColumns: `76px repeat(${T}, ${cell}px)` }}>
            <div />
            {Array.from({ length: T }, (_, k) => (
              <div key={k} className="flex h-16 items-end justify-center pb-1 font-mono text-[12px] font-semibold text-ink">
                <span style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>{word(tr.tokens[k])}</span>
              </div>
            ))}
            {Array.from({ length: T }, (_, q) => (
              <Row key={q} q={q} T={T} cell={cell} label={word(tr.tokens[q])} selected={q === r} weight={(k) => w(q, k)} onPick={() => setRow(q)} />
            ))}
          </div>
        </div>
      ) : (
        <ArrowView words={Array.from({ length: T }, (_, i) => word(tr.tokens[i]))} q={r} weights={rowW} />
      )}

      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="matrix-readout">
        Row {r + 1}, the word “<span className="font-mono">{word(tr.tokens[r])}</span>”: it may look at words 1 to {r + 1}. Most weight is on word {best + 1}, “{word(tr.tokens[best])}” ({fmt(rowW[best], 2)}). The row sums to{" "}
        <span className="font-mono" data-testid="matrix-rowsum">
          {fmt(sum, 2)}
        </span>
        .
      </p>
    </FigureFrame>
  );
}

function Row({ q, T, cell, label, selected, weight, onPick }: { q: number; T: number; cell: number; label: string; selected: boolean; weight: (k: number) => number; onPick: () => void }) {
  return (
    <>
      <button
        type="button"
        onClick={onPick}
        aria-pressed={selected}
        aria-label={`Row ${q + 1}, the word ${label}`}
        className={`truncate rounded-sm px-1 text-right text-[11px] ${selected ? "bg-ink font-semibold text-background" : "text-ink-soft hover:bg-surface-2"}`}
        style={{ height: cell }}
      >
        {q + 1}. {label}
      </button>
      {Array.from({ length: T }, (_, k) =>
        k > q ? (
          <div key={k} data-testid="matrix-masked" aria-hidden="true" style={{ height: cell }} className="bg-surface-2/40" />
        ) : (
          <div
            key={k}
            data-testid="matrix-cell"
            title={`from ${q + 1} to ${k + 1}: ${fmt(weight(k), 2)}`}
            onClick={onPick}
            className={`flex items-center justify-center text-[9px] ${selected ? "outline outline-1 outline-ink" : ""}`}
            style={{ height: cell, backgroundColor: `color-mix(in oklab, var(--info) ${Math.max(8, Math.round(weight(k) * 100))}%, var(--card))`, boxShadow: "inset 0 0 0 1px var(--border)", color: weight(k) > 0.5 ? "#fff" : "var(--ink-soft)" }}
          >
            {weight(k) >= 0.1 ? Math.round(weight(k) * 100) : ""}
          </div>
        ),
      )}
    </>
  );
}

function ArrowView({ words, q, weights }: { words: string[]; q: number; weights: number[] }) {
  const T = words.length;
  const W = Math.max(520, T * 38);
  const x = (i: number) => 24 + (i * (W - 48)) / Math.max(1, T - 1);
  const base = 150;
  return (
    <div className="mt-3 overflow-x-auto" data-testid="matrix-graph">
      <svg viewBox={`0 0 ${W} 190`} style={{ minWidth: W }} className="w-full" role="img" aria-label={`Arrows from word ${q + 1}, ${words[q]}, to the earlier words it attends to; thicker means more weight`}>
        {weights.map((a, k) =>
          k === q ? null : (
            <path
              key={k}
              d={`M${x(q)} ${base} Q${(x(q) + x(k)) / 2} ${base - 20 - Math.abs(q - k) * 11} ${x(k)} ${base}`}
              fill="none"
              strokeLinecap="round"
              strokeWidth={0.5 + a * 8}
              strokeOpacity={0.25 + 0.75 * a}
              className="stroke-info dark:stroke-info-bright"
            />
          ),
        )}
        {words.map((w, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={base + 6} r={i === q ? 5 : 3} className={i === q ? "fill-ink" : i < q ? "fill-ink-soft" : "fill-ink-faint"} />
            <text x={x(i)} y={base + 24} textAnchor="middle" className={`text-[10px] ${i === q ? "fill-ink font-semibold" : i < q ? "fill-ink" : "fill-ink-faint"}`}>
              {w}
            </text>
            {i <= q ? (
              <text x={x(i)} y={base + 38} textAnchor="middle" className="fill-ink-soft text-[9px]">
                {fmt(weights[i], 2)}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
    </div>
  );
}

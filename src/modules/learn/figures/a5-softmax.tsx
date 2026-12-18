"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { softmax } from "@/modules/learn/lib/softmax";
import { makeRng } from "@/modules/learn/lib/rng";

const N = 6;
const NAMES = ["the", "a", "cat", "dog", "sat", "ran"];

function scoresFor(seed: number): number[] {
  if (seed === 0) return [2.0, 1.0, 0.1, -0.5, 0.8, -1.2];
  const r = makeRng(seed);
  return Array.from({ length: N }, () => Math.round((r.normal() * 1.6) * 10) / 10);
}

/** One row of bars: scores, probabilities, or gradients, all drawn on the same horizontal list of six tokens. */
function Bars({ title, values, range, mark, fmtV, cls }: { title: string; values: number[]; range: [number, number]; mark: number; fmtV: (v: number) => string; cls: (i: number, v: number) => string }) {
  const [lo, hi] = range;
  const W = 220;
  const rowH = 22;
  const zero = ((0 - lo) / (hi - lo)) * W;
  return (
    <div>
      <p className="mb-1 text-[12px] font-semibold text-ink">{title}</p>
      <svg viewBox={`0 0 ${W + 90} ${rowH * N}`} className="w-full" role="img" aria-label={title}>
        <line x1={46 + zero} x2={46 + zero} y1={0} y2={rowH * N} className="stroke-ink-faint" />
        {values.map((v, i) => {
          const x0 = ((Math.min(0, v) - lo) / (hi - lo)) * W;
          const x1 = ((Math.max(0, v) - lo) / (hi - lo)) * W;
          return (
            <g key={i}>
              <text x={42} y={i * rowH + 15} textAnchor="end" className={i === mark ? "fill-ink text-[11px] font-semibold" : "fill-ink-soft text-[11px]"}>
                {NAMES[i]}
              </text>
              <rect x={46 + x0} y={i * rowH + 4} width={Math.max(1.5, x1 - x0)} height={14} rx={2} className={cls(i, v)} />
              <text x={W + 52} y={i * rowH + 15} className="fill-ink-soft font-mono text-[10px]">
                {fmtV(v)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Scores, then probabilities, then the loss and its gradient: the same six numbers seen at each stage of the softmax. */
export default function A5Softmax() {
  const [seed, setSeed] = useState(0);
  const [z, setZ] = useState<number[]>(scoresFor(0));
  const [temp, setTemp] = useState(1);
  const [truth, setTruth] = useState(2);
  const scaled = z.map((v) => v / temp);
  const p = softmax(scaled);
  const loss = -Math.log(p[truth]);
  const grad = p.map((v, i) => v - (i === truth ? 1 : 0));
  const reroll = () => {
    const s = seed + 1;
    setSeed(s);
    setZ(scoresFor(s));
  };

  return (
    <FigureFrame
      id="a5-softmax"
      title="Scores to probabilities, and the loss that follows"
      tag="Computed live"
      caption="A model's output is a list of unbounded scores. The softmax exponentiates them and divides by the total, so they come out positive and add up to one. The loss is minus the log of the probability given to the token that really came next, and its gradient at the scores is the simplest expression in the subject: the probabilities, with 1 subtracted at the right answer."
    >
      <div className="grid gap-5 md:grid-cols-3">
        <Bars title="1. Scores (any size, any sign)" values={scaled} range={[-6, 6]} mark={truth} fmtV={(v) => fmt(v)} cls={(i) => (i === truth ? "fill-ink" : "fill-ink-faint")} />
        <Bars title="2. Probabilities (add to 1)" values={p} range={[0, 1]} mark={truth} fmtV={(v) => fmt(v)} cls={(i) => (i === truth ? "fill-info" : "fill-info/40")} />
        <Bars title="3. Gradient at the scores: p − y" values={grad} range={[-1, 1]} mark={truth} fmtV={(v) => fmt(v)} cls={(_, v) => (v < 0 ? "fill-success" : "fill-danger")} />
      </div>
      <div className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="softmax-readout">
        Loss = −ln p({NAMES[truth]}) = <span className="font-mono font-semibold">{fmt(loss)}</span> nats
        <span className="text-ink-soft"> · as unsure as choosing between {fmt(Math.exp(loss), 1)} equally likely options</span>
        <span className="text-ink-soft"> · gradients add up to {fmt(grad.reduce((a, b) => a + b, 0))}</span>
      </div>
      <div className="mt-3 grid gap-x-8 gap-y-1.5 md:grid-cols-2">
        {z.map((v, i) => (
          <Slider key={i} label={`score ${NAMES[i]}`} value={v} min={-4} max={4} step={0.1} digits={1} onChange={(nv) => setZ((cur) => cur.map((q, j) => (j === i ? nv : q)))} labelWidth="w-20" />
        ))}
        <Slider label="temperature" value={temp} min={0.25} max={3} step={0.05} onChange={setTemp} labelWidth="w-20" />
        <Slider label="true token" value={truth} min={0} max={N - 1} step={1} digits={0} onChange={setTruth} labelWidth="w-20" />
      </div>
      <div className="mt-2 flex gap-1.5">
        <FigButton onClick={reroll}>New scores</FigButton>
        <FigButton onClick={() => { setSeed(0); setZ(scoresFor(0)); setTemp(1); setTruth(2); }}>Reset</FigButton>
      </div>
    </FigureFrame>
  );
}

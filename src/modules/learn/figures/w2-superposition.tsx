"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";

import { FigButton, Select, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { featureNorm, overlap, summarise, trainToy } from "@/modules/learn/lib/superposition";

const N = 5;
const DURATION = 6;
const COLS = ["var(--warning)", "var(--info)", "var(--success)", "var(--purple)", "var(--danger)"];
const DECAYS = [
  { id: "1", label: "equal" },
  { id: "0.9", label: "0.9 per feature" },
  { id: "0.7", label: "0.7 per feature" },
] as const;
const R = 110;
const UNIT = R / 1.25;
const fmt1 = (v: number) => v.toFixed(1).replace(/^-0\.0$/, "0.0");

/** A ReLU autoencoder squeezes five features through two dimensions (lesson W2). */
export default function W2Superposition() {
  const [S, setS] = useState(0.9);
  const [decay, setDecay] = useState<"1" | "0.9" | "0.7">("0.9");
  const [seed, setSeed] = useState(5);
  const dS = useDeferredValue(S);
  const run = useMemo(() => trainToy(N, 2, dS, Number(decay), 100 + seed), [dS, decay, seed]);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const snap = run.snaps[Math.round((Math.min(Math.max(tl.t, 0), DURATION) / DURATION) * (run.snaps.length - 1))];
  const W = snap.W;
  const sum = summarise(W, N);
  const msg =
    sum.kept <= 2
      ? "Dense inputs: two features at right angles, the others given up. No interference, and nothing stored for the rest."
      : (sum.worst > 0.05 ? `Largest overlap f${sum.worstPair[0] + 1}·f${sum.worstPair[1] + 1} = ${sum.worst.toFixed(2)}: the cost paid when both are on at once, which sparsity makes rare.` : "") +
        (sum.antipodal ? ` ${sum.antipodal} antipodal pair${sum.antipodal > 1 ? "s" : ""}: opposite directions cost little, because the ReLU cuts negative interference off.` : "");
  const cell = 34;
  return (
    <FigureFrame
      id="w2-superposition"
      title="Five features in two dimensions: a toy model of superposition"
      tag="Computed live"
      caption="A ReLU autoencoder squeezes five features through two dimensions and is trained here, 600 steps, seeded."
    >
      <div className="space-y-4" ref={root}>
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[1.4fr_1fr_auto]">
          <Slider label="sparsity" value={S} min={0} max={0.99} step={0.01} onChange={setS} labelWidth="w-16" />
          <Select label="importance" value={decay} options={DECAYS.map((d) => ({ id: d.id, label: d.label }))} onChange={setDecay} labelWidth="w-20" />
          <FigButton onClick={() => setSeed(seed + 1)}>Another seed</FigButton>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Train" />
        <div className="grid items-start gap-5 md:grid-cols-[auto_auto_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-center text-[11px] text-ink">feature directions W·eᵢ in the two hidden dimensions</p>
            <svg viewBox="-140 -140 280 280" className="mx-auto w-[260px]" role="img" aria-label="The five feature directions in two dimensions" data-testid="w2-compass">
              <line x1={-R - 6} x2={R + 6} y1={0} y2={0} className="stroke-border" />
              <line y1={-R - 6} y2={R + 6} x1={0} x2={0} className="stroke-border" />
              <circle r={UNIT} fill="none" className="stroke-border" strokeDasharray="3 3" />
              {Array.from({ length: N }, (_, i) => {
                const nn = featureNorm(W, N, i);
                const ex = W[i] * UNIT;
                const ey = -W[N + i] * UNIT;
                const ang = Math.atan2(ey, ex);
                const lx = (W[i] / (nn || 1)) * (nn * UNIT + 14);
                const ly = (-W[N + i] / (nn || 1)) * (nn * UNIT + 14);
                return (
                  <g key={i} opacity={nn < 0.3 ? 0.3 : 1} style={{ color: COLS[i] }}>
                    {nn > 0.03 ? (
                      <>
                        <line x1={0} y1={0} x2={ex} y2={ey} stroke="currentColor" strokeWidth={2.2} />
                        <polygon points="0,0 -8,-3.6 -8,3.6" fill="currentColor" transform={`translate(${ex} ${ey}) rotate(${(ang * 180) / Math.PI})`} />
                      </>
                    ) : null}
                    {nn >= 0.3 ? <text x={lx} y={ly + 4} textAnchor="middle" fill="currentColor" className="text-[11px] font-semibold">{`f${i + 1}`}</text> : null}
                  </g>
                );
              })}
              <text y={R + 24} textAnchor="middle" className="fill-ink-soft text-[9.5px]">dashed circle: length 1</text>
            </svg>
          </div>
          <div>
            <p className="mb-1 text-[11px] text-ink">interference WᵀW</p>
            <div className="grid gap-px" style={{ gridTemplateColumns: `20px repeat(${N}, ${cell}px)` }} data-testid="w2-matrix">
              <span />
              {COLS.map((c, j) => (
                <span key={j} className="text-center text-[10px]" style={{ color: c }}>{`f${j + 1}`}</span>
              ))}
              {Array.from({ length: N }, (_, i) => (
                <div key={i} className="contents">
                  <span className="flex items-center text-[10px]" style={{ color: COLS[i] }}>{`f${i + 1}`}</span>
                  {Array.from({ length: N }, (_, j) => {
                    const v = overlap(W, N, i, j);
                    return (
                      <span
                        key={j}
                        className="flex items-center justify-center font-mono text-[10px] text-ink"
                        style={{ height: cell, background: `color-mix(in oklab, ${v >= 0 ? "var(--info)" : "var(--danger)"} ${Math.round(Math.min(1, Math.abs(v) / 1.2) * 70)}%, var(--card))` }}
                      >
                        {fmt1(v)}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-1.5 text-[12px]" data-testid="w2-readout">
            <p className="text-[11px] font-semibold text-ink">‖Wᵢ‖ — how much of each feature survives</p>
            {Array.from({ length: N }, (_, i) => {
              const nn = featureNorm(W, N, i);
              return (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-24 shrink-0 font-mono text-[10px]" style={{ color: COLS[i] }}>{`f${i + 1} · I ${run.imp[i].toFixed(2)}`}</span>
                  <span className="h-2.5 rounded-sm" style={{ width: `${Math.max(0, Math.min(1.3, nn) / 1.3) * 100 * 0.6}%`, background: COLS[i], opacity: nn < 0.3 ? 0.35 : 1 }} />
                  <span className="font-mono text-[10px] text-ink-soft">{nn.toFixed(2)}</span>
                </div>
              );
            })}
            <p className="pt-1 font-mono text-[10.5px] text-ink-soft" data-testid="w2-step">{`step ${snap.step} of 600${Number.isFinite(snap.loss) ? ` · loss ${snap.loss.toFixed(4)}` : ""}`}</p>
            <p className="text-[12.5px] font-semibold" style={{ color: sum.kept > 2 ? "var(--warning)" : "var(--ink)" }} data-testid="w2-kept">{`${sum.kept} of ${N} features kept in 2 dimensions`}</p>
            <p className="text-[11px] leading-4 text-ink-soft" data-testid="w2-msg">{msg}</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useRef } from "react";

import { Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const DURATION = 9;
/** Seconds each stage takes to light; the rest of the loop holds the finished block. */
const SEG = [1, 1.6, 0.8, 1, 1.6, 0.8] as const;
const STAGES = [
  { name: "RMSNorm", kind: "norm", text: "fill-ink-soft" },
  { name: "grouped-query attention  ·  RoPE", kind: "sub", text: "fill-purple" },
  { name: "+ add to the stream", kind: "add", text: "fill-primary" },
  { name: "RMSNorm", kind: "norm", text: "fill-ink-soft" },
  { name: "SwiGLU feed-forward", kind: "sub", text: "fill-success" },
  { name: "+ add to the stream", kind: "add", text: "fill-primary" },
] as const;
const TOP = 10;
const ROWH = 34;
const GAP = 10;
const X0 = 150;
const BW = 440;
const SPINE = 120;

/** One transformer block, drawn once and lit stage by stage; the dense models in the snapshot repeat it (lesson G2). */
export default function G2Shared() {
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const starts = SEG.reduce<number[]>((acc, s, i) => [...acc, i ? acc[i - 1] + SEG[i - 1] : 0], []);
  const on = (i: number) => Math.min(1, Math.max(0, (tl.t - starts[i]) / SEG[i]));
  const total = STAGES.length * (ROWH + GAP);
  return (
    <FigureFrame
      id="g2-shared"
      title="What they all have in common"
      tag="Schematic"
      caption="One block, drawn once. Nearly every dense model in the snapshot is this, repeated — and the handful of models that are not say so loudly: BitNet swaps SwiGLU for a squared ReLU and drops the biases, Inkling drops rotary positions entirely, and the hybrids replace some of the attention outright."
    >
      <div ref={root} className="space-y-3">
        <svg viewBox={`0 0 760 ${TOP + total + 30}`} role="img" aria-label="One transformer block: norm, attention, add, norm, feed-forward, add, on a residual stream" className="w-full">
          <line x1={SPINE} x2={SPINE} y1={TOP} y2={TOP + total} className="stroke-primary" strokeWidth={2.4} />
          <text x={SPINE - 14} y={TOP + total / 2} textAnchor="middle" transform={`rotate(-90 ${SPINE - 14} ${TOP + total / 2})`} className="fill-primary text-[11px]">
            the residual stream
          </text>
          {STAGES.map((st, i) => {
            const y = TOP + i * (ROWH + GAP);
            const o = on(i);
            const live = o > 0.05 && o < 1;
            return (
              <g key={i} opacity={0.25 + 0.75 * o} data-testid="shared-stage">
                <rect x={X0} y={y} width={BW} height={ROWH} rx={7} className={`fill-surface-2 ${live ? "stroke-primary" : "stroke-border"}`} strokeWidth={live ? 2 : 1} />
                <text x={X0 + BW / 2} y={y + ROWH / 2 + 4} textAnchor="middle" className={`${st.text} text-[12px] font-semibold`}>
                  {st.name}
                </text>
                {st.kind === "add" ? (
                  <line x1={SPINE} x2={X0} y1={y + ROWH / 2} y2={y + ROWH / 2} className="stroke-primary" strokeWidth={1.6} />
                ) : st.kind === "sub" ? (
                  <line x1={SPINE} x2={X0} y1={y - GAP / 2} y2={y - GAP / 2} className="stroke-border" strokeDasharray="3 2" />
                ) : null}
              </g>
            );
          })}
          <text x={X0 + BW / 2} y={TOP + total + 16} textAnchor="middle" className="fill-ink-soft text-[11px]">
            repeat 24 to 62 times, then one more norm and the output head
          </text>
        </svg>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

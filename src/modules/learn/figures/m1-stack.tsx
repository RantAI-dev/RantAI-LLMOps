"use client";

import { useMemo, useRef, useState } from "react";

import { Select, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { STACKS, STACK_LEN, stackWeights, traceStack, type StackId } from "@/modules/learn/lib/vision";

const DURATION = 6;
const W = 720;
const ROW = 40;
const XL = 92;
const XR = W - 128;
const CW = (XR - XL) / STACK_LEN;
const count = (v: number) => Math.round(v).toLocaleString("en-GB");

/** The receptive field of a stack, traced back from one unit at the top (lesson M1). */
export default function M1Stack() {
  const [stack, setStack] = useState<StackId>("pool");
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const tr = useMemo(() => traceStack(STACKS[stack].layers), [stack]);
  const { rows, sets, edges } = tr;
  const top = rows.length - 1;
  const reveal = Math.min(top, Math.floor((tl.t / DURATION) * (top + 1) * 1.0001));
  const lowest = top - reveal;
  const yOf = (l: number) => 22 + (top - l) * ROW;
  const wts = stackWeights(rows);
  const H = rows.length * ROW + 45 + 36;
  return (
    <FigureFrame
      id="m1-stack"
      title="Receptive field: what one unit at the top can see"
      tag="Computed live"
      caption="A one-dimensional slice through a stack of layers. One unit at the top is chosen; the highlighted units below are **exactly** the ones that feed it, traced back layer by layer as the timeline runs. Each 3×3 layer adds 2 × (the spacing of its inputs) to the field; a pooling layer doubles that spacing for every layer above it."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Select label="stack" value={stack} onChange={setStack} options={(Object.keys(STACKS) as StackId[]).map((id) => ({ id, label: STACKS[id].name }))} labelWidth="w-14" />
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Trace" />
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Units of each layer; the ones that feed one unit at the top are highlighted" className="w-full">
          {Array.from({ length: top - lowest }, (_, q) => {
            const l = top - q;
            const r = rows[l];
            const b = rows[l - 1];
            return edges[l].map(([u, idx], e) => (
              <line key={`${l}-${e}`} x1={XL + (r.start + u * r.jump) * CW} y1={yOf(l) + 7} x2={XL + (b.start + idx * b.jump) * CW} y2={yOf(l - 1) - 7} className="stroke-primary" strokeOpacity={0.5} strokeWidth={1} />
            ));
          })}
          {rows.map((r, l) => {
            const y = yOf(l);
            const shown = l >= lowest;
            return (
              <g key={l}>
                {Array.from({ length: r.len }, (_, i) => {
                  const cx = XL + (r.start + i * r.jump) * CW;
                  const w = Math.max(2, r.jump * CW - 2);
                  const on = l >= lowest && sets[l].has(i);
                  return <rect key={i} x={cx - w / 2} y={y - 7} width={w} height={14} rx={Math.min(3, w / 3)} className={on ? "fill-primary" : "fill-surface-2"} />;
                })}
                <text x={XL - 10} y={y + 3.5} textAnchor="end" className="fill-ink text-[10.5px]">{r.name}</text>
                <text x={W - 14} y={y - 3} textAnchor="end" className={`font-mono text-[10px] ${shown ? "fill-primary" : "fill-ink-soft"}`}>{`field ${r.rf} px`}</text>
                <text x={W - 14} y={y + 10} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{`${r.len} wide`}</text>
              </g>
            );
          })}
        </svg>
        <p className="text-[11px] leading-5 text-ink-soft" data-testid="m1-stack-note">
          {`Top unit sees ${wts.rf} px. With 64 channels per layer this stack has ${count(wts.stack)} weights; one ${wts.rf}×${wts.rf} convolution with the same field would have ${count(wts.single)}.`}
        </p>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useRef, useState } from "react";

import { Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LOOP, effectiveB, loopWalk } from "@/modules/learn/lib/catalog";

const DURATION = 10;
const LAYER = 15;
const N = LOOP.layers;
const TOP = 24;
const BOT = TOP + N * LAYER;
const X0 = 70;
const BW = 190;
const ease = (x: number) => x * x * (3 - 2 * x);

/** A token walks 24 layers, the middle twelve of them several times over the same weights (lesson G6). */
export default function G6Loop() {
  const [times, setTimes] = useState(3);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const walk = loopWalk(times);
  const at = Math.min(walk.length - 1, Math.floor(ease(tl.t / DURATION) * walk.length));
  const visits = new Array<number>(N).fill(0);
  for (let i = 0; i <= at; i++) visits[walk[i]]++;
  const yTop = BOT - (LOOP.to + 1) * LAYER;
  const yBot = BOT - LOOP.from * LAYER;
  const rows: [string, string, string][] = [
    ["layers in the file", String(N), "text-ink"],
    ["layers a token runs", String(walk.length), "text-primary"],
    ["parameters in the file", `${LOOP.total} B`, "text-ink"],
    ["active per token", `${LOOP.active} B`, "text-purple"],
    ["effective computation", `${fmt(effectiveB(times), 1)} B`, "text-primary"],
  ];
  return (
    <FigureFrame
      id="g6-loop"
      title="Depth without more parameters"
      tag="Computed live"
      caption="Inkling 2 Mini runs the middle twelve of its twenty-four layers **three times over the same weights**. The file holds 26.4 B parameters, a token activates 3.4 B of them, and the computation it receives is worth about 5.4 B — three different numbers that a single \u201Csize\u201D cannot express."
    >
      <div ref={root} className="space-y-3">
        <Slider label="times round the loop" value={times} min={1} max={5} step={1} digits={0} onChange={setTimes} labelWidth="w-36" />
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <svg viewBox={`0 0 340 ${BOT + 24}`} role="img" aria-label="Twenty-four layers; the middle twelve are visited more than once" className="mx-auto w-full max-w-[380px]">
            {Array.from({ length: N }, (_, i) => {
              const y = BOT - (i + 1) * LAYER;
              const inLoop = i >= LOOP.from && i <= LOOP.to;
              const v = visits[i];
              const cur = walk[at] === i;
              const deep = inLoop && v / times > 0.55;
              return (
                <g key={i}>
                  <rect x={X0} y={y} width={BW} height={LAYER - 2} rx={3} className={`${inLoop ? "fill-primary" : "fill-info"} ${cur ? "stroke-primary" : "stroke-border"}`} fillOpacity={v ? Math.min(1, Math.max(0.25, v / times)) * (inLoop ? 1 : 0.7) : 0.06} strokeWidth={cur ? 2 : 1} />
                  <text x={X0 + 7} y={y + LAYER / 2 + 1} className={`${deep ? "fill-primary-foreground" : "fill-ink-soft"} text-[9px]`}>
                    layer {i + 1}
                  </text>
                  {v > 1 ? (
                    <text x={X0 + BW - 8} y={y + LAYER / 2 + 1} textAnchor="end" className={`${deep ? "fill-primary-foreground" : "fill-primary"} font-mono text-[9px]`}>
                      ×{v}
                    </text>
                  ) : null}
                </g>
              );
            })}
            <path d={`M ${X0 + BW + 6} ${yTop + 4} C ${X0 + BW + 52} ${yTop + 4}, ${X0 + BW + 52} ${yBot - 4}, ${X0 + BW + 6} ${yBot - 4}`} className="fill-none stroke-primary" strokeWidth={2} />
            <path d={`M ${X0 + BW + 7} ${yBot - 4} l 7 -4 l 0 8 z`} className="fill-primary" />
            <text x={X0 + BW + 14} y={yBot + 12} textAnchor="middle" className="fill-primary text-[11.5px] font-bold">
              {times}×
            </text>
            <text x={X0} y={BOT + 16} className="fill-ink-soft text-[10px]">
              step {at + 1} of {walk.length}
            </text>
          </svg>
          <div className="space-y-2.5 self-center">
            <dl className="space-y-1.5 text-[13px]" data-testid="loop-rows">
              {rows.map(([k, v, c]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className={`font-mono font-semibold ${c}`}>{v}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[11.5px] leading-5 text-ink-soft">The loop costs time, not memory: the same weights are read again, so a model can be made to think harder without being made larger.</p>
          </div>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

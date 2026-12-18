"use client";

import { useState } from "react";

import { Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { lrAt } from "@/modules/learn/lib/schedule";

const W = 520;
const H = 230;
const PAD = { l: 44, r: 14, t: 14, b: 28 };

/** Warm-up then cosine decay, with the rate at any chosen step read off. */
export default function A6Schedule() {
  const [peak, setPeak] = useState(0.006);
  const [warmup, setWarmup] = useState(40);
  const [steps, setSteps] = useState(2600);
  const [at, setAt] = useState(1300);
  const ymax = 0.02;
  const sx = (s: number) => PAD.l + (s / steps) * (W - PAD.l - PAD.r);
  const sy = (v: number) => H - PAD.b - (v / ymax) * (H - PAD.t - PAD.b);
  const n = 200;
  const pts = Array.from({ length: n + 1 }, (_, k) => {
    const s = (k * steps) / n;
    return `${sx(s).toFixed(1)},${sy(lrAt(s, { peak, warmup, steps })).toFixed(1)}`;
  });
  const sched = { peak, warmup, steps };
  const step = Math.min(at, steps);
  return (
    <FigureFrame
      id="a6-schedule"
      title="The learning rate over a run"
      tag="Computed live"
      caption="The rate is a curve, not a single number. A short warm-up covers the first steps, taken by a freshly initialised model for which a large step is wasted at best. A cosine decay then turns the end of the run into a fine polish instead of a continued stumble, and it stops at a tenth of the peak rather than at zero."
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Learning rate against training step" className="w-full">
        {[0, 0.005, 0.01, 0.015, 0.02].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
            <text x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" className="fill-ink-soft text-[10px]">
              {v.toFixed(3)}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={f} x={sx(f * steps)} y={H - 10} textAnchor="middle" className="fill-ink-soft text-[10px]">
            {Math.round(f * steps)}
          </text>
        ))}
        <polyline fill="none" strokeWidth="2.2" className="stroke-info" points={pts.join(" ")} />
        <line x1={sx(warmup)} x2={sx(warmup)} y1={PAD.t} y2={H - PAD.b} className="stroke-success" strokeDasharray="4 3" />
        <text x={sx(warmup) + 5} y={PAD.t + 8} className="fill-ink-soft text-[10px] font-semibold">
          warm-up ends
        </text>
        <line x1={sx(step)} x2={sx(step)} y1={PAD.t} y2={H - PAD.b} className="stroke-ink-soft" strokeDasharray="4 3" />
        <circle cx={sx(step)} cy={sy(lrAt(step, sched))} r="5" className="fill-danger" />
      </svg>
      <p className="mt-1 rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] text-ink" aria-live="polite" data-testid="schedule-readout">
        step {Math.round(step)} · learning rate {lrAt(step, sched).toFixed(5)} · final rate {lrAt(steps, sched).toFixed(5)}
      </p>
      <div className="mt-3 grid gap-x-8 gap-y-1.5 md:grid-cols-2">
        <Slider label="peak rate" value={peak} min={0.001} max={0.02} step={0.001} digits={3} onChange={setPeak} labelWidth="w-20" />
        <Slider label="warm-up steps" value={warmup} min={0} max={300} step={10} digits={0} onChange={setWarmup} labelWidth="w-20" />
        <Slider label="run length" value={steps} min={400} max={4000} step={100} digits={0} onChange={(v) => { setSteps(v); setAt((a) => Math.min(a, v)); }} labelWidth="w-20" />
        <Slider label="look at step" value={step} min={0} max={steps} step={10} digits={0} onChange={setAt} labelWidth="w-20" />
      </div>
    </FigureFrame>
  );
}

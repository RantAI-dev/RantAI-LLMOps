"use client";

import { useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const W = 520;
const H = 230;
const PAD = { l: 34, r: 14, t: 12, b: 28 };
const YMAX = 6.5;
const sx = (p: number) => PAD.l + p * (W - PAD.l - PAD.r);
const sy = (y: number) => H - PAD.b - (Math.min(y, YMAX) / YMAX) * (H - PAD.t - PAD.b);
const ps = Array.from({ length: 200 }, (_, k) => 0.002 + (k * 0.998) / 199);

/** The surprise -ln p against the probability the model gave, with the bits, odds and perplexity it corresponds to. */
export default function A5Surprise() {
  const [p, setP] = useState(0.25);
  const nats = -Math.log(p);
  return (
    <FigureFrame
      id="a5-surprise"
      title="What a log-probability means"
      tag="Computed live"
      caption="Minus the log of a probability measures surprise, in nats: zero when you were sure, 0.69 when it was a coin toss and 4.6 when you gave it one chance in a hundred. Averaged over a text and exponentiated, it becomes perplexity, the number of equally likely options the model was in effect choosing between."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_210px]">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Surprise, minus log p, against the probability given" className="w-full">
          {[0, 2, 4, 6].map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
              <text x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" className="fill-ink-soft text-[10px]">
                {v}
              </text>
            </g>
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <text key={v} x={sx(v)} y={H - 10} textAnchor="middle" className="fill-ink-soft text-[10px]">
              {v}
            </text>
          ))}
          <text x={W - PAD.r} y={H - 10} textAnchor="end" className="fill-ink-soft text-[10px]">
            p given to the true token
          </text>
          <polyline fill="none" strokeWidth="2.2" className="stroke-info" points={ps.map((q) => `${sx(q).toFixed(1)},${sy(-Math.log(q)).toFixed(1)}`).join(" ")} />
          <line x1={sx(p)} x2={sx(p)} y1={PAD.t} y2={H - PAD.b} className="stroke-ink-soft" strokeDasharray="4 3" />
          <circle cx={sx(p)} cy={sy(nats)} r="5" className="fill-danger" />
        </svg>
        <dl className="space-y-1.5 text-[13px]" aria-live="polite" data-testid="surprise-readout">
          <div className="flex justify-between"><dt className="text-ink-soft">probability</dt><dd className="font-mono">{fmt(p * 100, 1)} %</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">surprise</dt><dd className="font-mono font-semibold">{fmt(nats)} nats</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">in bits</dt><dd className="font-mono">{fmt(nats / Math.LN2)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">odds</dt><dd className="font-mono">1 in {fmt(1 / p, 1)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">perplexity if always so</dt><dd className="font-mono">{fmt(Math.exp(nats), 1)}</dd></div>
        </dl>
      </div>
      <Slider label="probability" value={p} min={0.002} max={1} step={0.002} digits={3} onChange={setP} labelWidth="w-20" />
      <p className="mt-2 text-[12px] leading-5 text-ink-soft">
        Being right but unsure costs a little; being confident and wrong costs a great deal. The curve rises without limit as p approaches zero, which is why a model must never give any token a probability of exactly zero.
      </p>
    </FigureFrame>
  );
}

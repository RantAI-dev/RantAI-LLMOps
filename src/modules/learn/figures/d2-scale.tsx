"use client";

import { useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { bestForBudget, isoComputeCurve } from "@/modules/learn/lib/scaling";

const fmtN = (x: number) => (x >= 1e12 ? `${(x / 1e12).toFixed(2)} T` : x >= 1e9 ? `${(x / 1e9).toFixed(1)} B` : x >= 1e6 ? `${(x / 1e6).toFixed(0)} M` : x.toExponential(1));

/** The Chinchilla fit: for a fixed budget of arithmetic, the loss against model size, with the best size marked (lesson D2). */
export default function D2Scale() {
  const [logC, setLogC] = useState(21);
  const C = Math.pow(10, logC);
  const best = bestForBudget(C);
  const pts = isoComputeCurve(C);
  const lower = isoComputeCurve(C / 10, 0.06);
  const upper = isoComputeCurve(C * 10, 0.06);
  const frame = { w: 520, h: 250, l: 44, r: 14, t: 16, b: 34 };
  const rows: [string, string][] = [
    ["budget", `1e${fmt(logC, 1)} FLOPs`],
    ["best size", fmtN(best.N)],
    ["tokens to show it", fmtN(best.D)],
    ["tokens per parameter", fmt(best.D / best.N, 1)],
    ["predicted loss", fmt(best.loss, 3)],
  ];
  return (
    <FigureFrame
      id="d2-scale"
      title="How much model, how much data"
      tag="Computed live"
      caption="For a fixed amount of arithmetic there is a best split between making the model bigger and showing it more text. The curves are the published Chinchilla fit, a formula and not a measurement taken here, and the marker is the best model for the budget on the slider."
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_230px]">
        <LinePlot
          frame={frame}
          x={[6, 12]}
          y={[1.6, 5]}
          xTicks={[6, 7, 8, 9, 10, 11, 12]}
          yTicks={[2, 3, 4, 5]}
          xFormat={(v) => `1e${v}`}
          xLabel="parameters (powers of ten)"
          yLabel="loss"
          label="Predicted loss against model size at a fixed compute budget"
          series={[
            { points: lower, className: "stroke-border", dash: "4 3", width: 1.2 },
            { points: upper, className: "stroke-border", dash: "4 3", width: 1.2 },
            { points: pts, className: "stroke-info", width: 2.2 },
          ]}
        >
          {(s) => (
            <g data-testid="scale-marker" data-logn={best.logN.toFixed(3)}>
              <line x1={s.X(best.logN)} x2={s.X(best.logN)} y1={s.Y(best.loss)} y2={frame.h - frame.b} className="stroke-info" strokeDasharray="3 3" />
              <circle cx={s.X(best.logN)} cy={s.Y(best.loss)} r="5" className="fill-info" />
            </g>
          )}
        </LinePlot>
        <dl className="space-y-1.5 self-center text-[13px]" aria-live="polite" data-testid="scale-readout">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-ink-soft">{k}</dt>
              <dd className="font-mono whitespace-nowrap text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="mt-3">
        <Slider label="budget (FLOPs)" value={logC} min={18} max={25} step={0.1} digits={1} onChange={setLogC} labelWidth="w-28" />
      </div>
      <p className="mt-2 text-[12px] leading-5 text-ink-soft">
        L(N, D) = 1.69 + 406.4 · N<sup>-0.34</sup> + 410.7 · D<sup>-0.28</sup>, with compute C ≈ 6ND (Hoffmann et al., 2022). The dashed curves are a budget ten times smaller and ten times larger. Chinchilla&apos;s rule of thumb is about 20 tokens per parameter; the fitted law says the ratio grows with the budget (lesson S6).
      </p>
    </FigureFrame>
  );
}

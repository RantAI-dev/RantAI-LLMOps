"use client";

import { useState, type PointerEvent } from "react";

import { ACT, type ActName } from "@/modules/learn/lib/activations";
import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const NAMES: ActName[] = ["tanh", "sigmoid", "relu"];
const CLS: Record<string, { stroke: string; fill: string }> = {
  tanh: { stroke: "stroke-info", fill: "fill-info" },
  sigmoid: { stroke: "stroke-success", fill: "fill-success" },
  relu: { stroke: "stroke-danger", fill: "fill-danger" },
};
const W = 520;
const H = 250;
const PAD = { l: 34, r: 14, t: 12, b: 28 };
const X0 = -4;
const X1 = 4;
const Y0 = -1.1;
const Y1 = 2.4;
const sx = (x: number) => PAD.l + ((x - X0) / (X1 - X0)) * (W - PAD.l - PAD.r);
const sy = (y: number) => H - PAD.b - ((y - Y0) / (Y1 - Y0)) * (H - PAD.t - PAD.b);
const xs = Array.from({ length: 161 }, (_, k) => X0 + (k * (X1 - X0)) / 160);

/** The three squashing functions, and the slope each one has at the chosen input. */
export default function A2Acts() {
  const [x, setX] = useState(0.8);
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const v = X0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (X1 - X0);
    setX(Math.max(X0, Math.min(X1, Math.round(v * 20) / 20)));
  };
  return (
    <FigureFrame
      id="a2-acts"
      title="The squash, and why a network needs one"
      tag="Computed live"
      caption="Without an activation, stacked layers collapse into one matrix and the whole network is a single straight cut. The bend is what makes depth worth having. tanh levels off at ±1, sigmoid at 0 and 1, ReLU keeps the positive side and drops the rest. What gradient descent actually works with is the slope."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_230px]">
        <div>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Plots of tanh, sigmoid and ReLU"
            className="w-full cursor-crosshair touch-none"
            onPointerMove={(e) => e.buttons === 1 && onMove(e)}
            onPointerDown={onMove}
          >
            {[-1, 0, 1].map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
                <text x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" className="fill-ink-soft text-[10px]">
                  {v}
                </text>
              </g>
            ))}
            {[-4, -2, 0, 2, 4].map((v) => (
              <text key={v} x={sx(v)} y={H - 10} textAnchor="middle" className="fill-ink-soft text-[10px]">
                {v}
              </text>
            ))}
            <line x1={sx(0)} x2={sx(0)} y1={PAD.t} y2={H - PAD.b} className="stroke-ink-faint" />
            <clipPath id="a2-acts-clip">
              <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} />
            </clipPath>
            {NAMES.map((n) => (
              <polyline
                key={n}
                clipPath="url(#a2-acts-clip)"
                fill="none"
                strokeWidth="2.2"
                className={CLS[n].stroke}
                points={xs
                  .map((v) => [sx(v), sy(ACT[n].f(v))].map((q) => q.toFixed(1)).join(","))
                  .join(" ")}
              />
            ))}
            <text x={sx(Y1) + 6} y={PAD.t + 12} className="fill-danger stroke-card stroke-[3] text-[10px] [paint-order:stroke]">
              ReLU keeps rising
            </text>
            <line x1={sx(x)} x2={sx(x)} y1={PAD.t} y2={H - PAD.b} className="stroke-ink-soft" strokeDasharray="4 3" />
            {NAMES.map((n) => {
              const y = ACT[n].f(x);
              return y <= Y1 ? <circle key={n} cx={sx(x)} cy={sy(y)} r="4" className={CLS[n].fill} /> : null;
            })}
          </svg>
          <Slider label="input x" value={x} min={X0} max={X1} step={0.05} onChange={setX} labelWidth="w-14" />
          <p className="mt-1 text-[12px] text-ink-soft">You can also drag across the plot.</p>
        </div>
        <div aria-live="polite" data-testid="acts-readout">
          <p className="mb-2 text-[12px] font-semibold text-ink">Slope at x = {fmt(x)}</p>
          <ul className="space-y-2">
            {NAMES.map((n) => {
              const d = ACT[n].slope(x);
              return (
                <li key={n} className="text-[13px]">
                  <div className="flex items-baseline justify-between">
                    <span className="font-medium text-ink">{ACT[n].label}</span>
                    <span className="font-mono text-[12px] text-ink-soft">
                      value {fmt(ACT[n].f(x))} · slope <span className="font-semibold text-ink">{fmt(d)}</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-surface-2">
                    <div className={`h-2 rounded-full ${n === "tanh" ? "bg-info" : n === "sigmoid" ? "bg-success" : "bg-danger"}`} style={{ width: `${Math.max(1.5, Math.min(1, d) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[12px] leading-5 text-ink-soft">A slope near zero means almost no gradient reaches that neuron.</p>
          <p className="mt-1 text-[12px] leading-5 text-ink-soft" data-testid="relu-zero-note">
            ReLU has a corner at x = 0, where its slope is undefined. Training code takes it as 0 by convention, which is what you see there.
          </p>
        </div>
      </div>
    </FigureFrame>
  );
}

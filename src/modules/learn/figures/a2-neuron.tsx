"use client";

import { useEffect, useRef, useState } from "react";

import { ACT, type ActName } from "@/modules/learn/lib/activations";
import { lineInSquare } from "@/modules/learn/lib/geometry";
import { Slider, fmt } from "@/modules/learn/figures/controls";
import { paintField } from "@/modules/learn/figures/field";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";

const HALF = 4;

/** What a field value of `act(z)` looks like on a -1..1 colour scale. */
function shade(act: ActName, z: number): number {
  const v = ACT[act].f(z);
  if (act === "sigmoid") return 2 * v - 1;
  if (act === "relu") return Math.tanh(v);
  if (act === "linear") return Math.tanh(v / 3);
  return v;
}

/** One neuron with two inputs: its weights and bias fix a line in the plane, and its activation shades the two sides. */
export default function A2Neuron() {
  const [w1, setW1] = useState(1.4);
  const [w2, setW2] = useState(-1);
  const [b, setB] = useState(0.4);
  const [act, setAct] = useState<ActName>("tanh");
  const pal = useThemeColors();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    paintField(canvas.current, (x, y) => shade(act, w1 * x + w2 * y + b), HALF, pal);
  }, [w1, w2, b, act, pal]);

  const seg = lineInSquare(w1, w2, b, HALF);
  const norm = Math.hypot(w1, w2);
  const arrow = norm > 1e-6 ? [(w1 / norm) * 1.6, (w2 / norm) * 1.6] : null;
  const crossX = Math.abs(w1) > 1e-6 ? -b / w1 : null;
  const crossY = Math.abs(w2) > 1e-6 ? -b / w2 : null;
  const sign = (v: number) => (v < 0 ? "−" : "+");

  return (
    <FigureFrame
      id="a2-neuron"
      title="One neuron, two inputs"
      tag="Computed live"
      caption="A neuron scores a point with w₁x₁ + w₂x₂ + b and then squashes the score. The dashed line is where the score is zero: the weights turn it, the bias slides it, and the activation sets how sharp the edge is. A single neuron can only ever cut the plane in two."
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
        <div>
          <div className="relative aspect-square w-full max-w-[300px] overflow-hidden rounded-md border border-hairline">
            <canvas ref={canvas} width={64} height={64} className="absolute inset-0 size-full" aria-hidden />
            <svg viewBox={`${-HALF} ${-HALF} ${2 * HALF} ${2 * HALF}`} className="absolute inset-0 size-full" role="img" aria-label="The neuron's decision line over the plane">
              <line x1={-HALF} y1="0" x2={HALF} y2="0" className="stroke-ink-faint" strokeWidth="1" vectorEffect="non-scaling-stroke" opacity="0.5" />
              <line x1="0" y1={-HALF} x2="0" y2={HALF} className="stroke-ink-faint" strokeWidth="1" vectorEffect="non-scaling-stroke" opacity="0.5" />
              {seg ? <line x1={seg[0][0]} y1={-seg[0][1]} x2={seg[1][0]} y2={-seg[1][1]} className="stroke-ink" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" data-testid="neuron-line" /> : null}
              {arrow ? <line x1="0" y1="0" x2={arrow[0]} y2={-arrow[1]} className="stroke-ink" strokeWidth="2.2" vectorEffect="non-scaling-stroke" /> : null}
              <circle cx="0" cy="0" r="0.09" className="fill-ink" />
            </svg>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-soft">
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-danger" aria-hidden /> negative
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-info" aria-hidden /> positive
            </span>
            <span>Arrow: the weight direction</span>
          </div>
        </div>
        <div className="space-y-2">
          <Slider label="w₁" value={w1} min={-3} max={3} step={0.05} onChange={setW1} labelWidth="w-14" />
          <Slider label="w₂" value={w2} min={-3} max={3} step={0.05} onChange={setW2} labelWidth="w-14" />
          <Slider label="bias" value={b} min={-4} max={4} step={0.05} onChange={setB} labelWidth="w-14" />
          <label className="flex items-center gap-2 text-[13px]">
            <span className="w-14 shrink-0 text-ink-soft">squash</span>
            <select
              value={act}
              onChange={(e) => setAct(e.target.value as ActName)}
              aria-label="Activation function"
              className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-ink"
            >
              {(Object.keys(ACT) as ActName[]).map((k) => (
                <option key={k} value={k}>
                  {ACT[k].label}
                </option>
              ))}
            </select>
          </label>
          <div className="rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] leading-6 text-ink" aria-live="polite" data-testid="neuron-readout">
            <div>
              score = {fmt(w1)}·x₁ {sign(w2)} {fmt(Math.abs(w2))}·x₂ {sign(b)} {fmt(Math.abs(b))}
            </div>
            <div className="text-ink-soft">
              crosses the x₁ axis at {crossX === null ? "never" : fmt(crossX)}; the x₂ axis at {crossY === null ? "never" : fmt(crossY)}
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

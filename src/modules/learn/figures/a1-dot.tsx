"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const COL0 = 112;
const COL_W = 100;

const PRESETS: Record<string, { x: number[]; w: number[] }> = {
  start: { x: [1.2, -0.8, 0.5, 2.0], w: [1.0, -0.5, 0.6, 0.9] },
  same: { x: [1.5, 0.5, -1.0, 2.0], w: [1.2, 0.6, -0.8, 1.6] },
  unrelated: { x: [1.0, 1.0, -1.0, -1.0], w: [1.0, -1.0, 1.0, -1.0] },
  opposite: { x: [1.5, 0.5, -1.0, 2.0], w: [-1.2, -0.6, 0.8, -1.6] },
};

/** Two lists of four numbers: the products, one by one, and their sum. */
export default function A1Dot() {
  const [x, setX] = useState(PRESETS.start.x);
  const [w, setW] = useState(PRESETS.start.w);
  const [preset, setPreset] = useState<string | null>("start");

  const prod = x.map((v, i) => v * w[i]);
  const sum = prod.reduce((a, b) => a + b, 0);
  const nx = Math.hypot(...x);
  const nw = Math.hypot(...w);
  const lean = nx < 1e-9 || nw < 1e-9 ? 0 : sum / (nx * nw);
  const verdict =
    nx < 1e-9 || nw < 1e-9
      ? "Give both lists some non-zero numbers."
      : lean > 0.5
        ? "The lists lean the same way: a large positive sum."
        : lean < -0.5
          ? "The lists lean opposite ways: a negative sum."
          : "The lists are roughly unrelated: a sum near zero.";

  const set = (which: "x" | "w", i: number, v: number) => {
    setPreset(null);
    (which === "x" ? setX : setW)((cur) => cur.map((c, k) => (k === i ? v : c)));
  };
  const load = (key: string) => {
    setPreset(key);
    setX(PRESETS[key].x);
    setW(PRESETS[key].w);
  };

  const base = 172;
  const px = 9; // pixels per unit of product
  const cell = (i: number) => COL0 + i * COL_W;

  return (
    <FigureFrame
      id="a1-dot"
      title="A dot product, one term at a time"
      tag="Computed live"
      caption="Two lists of equal length turn into a single number: multiply them position by position, then add the products up. Every other operation in the course is assembled from this one."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
        <div>
          <svg viewBox="0 0 520 214" role="img" aria-label="The four products of x and w, and their sum" className="w-full">
            <text x="8" y="32" className="fill-ink text-[15px] font-semibold">
              x
            </text>
            <text x="8" y="74" className="fill-ink text-[15px] font-semibold">
              w
            </text>
            <text x="8" y="122" className="fill-ink-soft text-[13px]">
              x × w
            </text>
            {x.map((xi, i) => (
              <g key={i}>
                <rect x={cell(i)} y="12" width="80" height="32" rx="5" className="fill-surface-2 stroke-border" />
                <text x={cell(i) + 40} y="33" textAnchor="middle" className="fill-ink font-mono text-[14px]">
                  {fmt(xi, 1)}
                </text>
                <rect x={cell(i)} y="54" width="80" height="32" rx="5" className="fill-surface-2 stroke-border" />
                <text x={cell(i) + 40} y="75" textAnchor="middle" className="fill-ink font-mono text-[14px]">
                  {fmt(w[i], 1)}
                </text>
                <text x={cell(i) + 40} y="122" textAnchor="middle" className={prod[i] >= 0 ? "fill-info font-mono text-[14px]" : "fill-danger font-mono text-[14px]"}>
                  {prod[i] >= 0 ? "+" : ""}
                  {fmt(prod[i])}
                </text>
                <rect
                  x={cell(i) + 24}
                  y={prod[i] >= 0 ? base - prod[i] * px : base}
                  width="32"
                  height={Math.max(1, Math.abs(prod[i]) * px)}
                  rx="2"
                  className={prod[i] >= 0 ? "fill-info" : "fill-danger"}
                  fillOpacity="0.75"
                />
              </g>
            ))}
            <line x1={COL0} x2={COL0 + 3 * COL_W + 80} y1={base} y2={base} className="stroke-ink-faint" />
          </svg>
          <p className="mt-1 text-[13px] text-ink-soft">
            Bars above the line are positive products, bars below it are negative.
          </p>
        </div>
        <div className="space-y-2">
          <div className="grid gap-1.5">
            {x.map((v, i) => (
              <Slider key={`x${i}`} label={`x${i + 1}`} value={v} min={-3} max={3} step={0.1} digits={1} onChange={(n) => set("x", i, n)} labelWidth="w-7" />
            ))}
            {w.map((v, i) => (
              <Slider key={`w${i}`} label={`w${i + 1}`} value={v} min={-3} max={3} step={0.1} digits={1} onChange={(n) => set("w", i, n)} labelWidth="w-7" />
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <FigButton pressed={preset === "same"} onClick={() => load("same")}>
              Same way
            </FigButton>
            <FigButton pressed={preset === "unrelated"} onClick={() => load("unrelated")}>
              Unrelated
            </FigButton>
            <FigButton pressed={preset === "opposite"} onClick={() => load("opposite")}>
              Opposite
            </FigButton>
            <FigButton pressed={preset === "start"} onClick={() => load("start")}>
              Reset
            </FigButton>
          </div>
        </div>
      </div>
      <div className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-sm text-ink" aria-live="polite">
        <span className="font-mono">
          x · w = <output data-testid="dot-sum" className="font-semibold">{fmt(sum)}</output>
        </span>
        <span className="ml-3 text-ink-soft">{verdict}</span>
      </div>
    </FigureFrame>
  );
}

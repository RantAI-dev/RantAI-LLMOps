"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const HEAD_DIM = 8;
const THETA = 10000;
const PAIRS = HEAD_DIM / 2;
const FREQ = Array.from({ length: PAIRS }, (_, j) => Math.pow(THETA, (-2 * j) / HEAD_DIM));
/** Fixed example query and key, as pairs (x, y). */
const Q: [number, number][] = [[1.0, 0.4], [0.8, -0.6], [-0.5, 0.9], [0.7, 0.7]];
const K: [number, number][] = [[0.9, 0.3], [0.5, 0.8], [0.6, -0.7], [-0.4, 0.8]];

const rot = ([x, y]: [number, number], a: number): [number, number] => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/** The score of a query at position m with a key at position n, after both are rotated by their positions. */
export function ropeScore(m: number, n: number): number {
  let s = 0;
  for (let j = 0; j < PAIRS; j++) {
    const q = rot(Q[j], m * FREQ[j]);
    const k = rot(K[j], n * FREQ[j]);
    s += q[0] * k[0] + q[1] * k[1];
  }
  return s;
}

const RANGE = 79;

/** Rotary position encoding: every pair of numbers is turned by an angle proportional to the word's position. */
export default function C5Rope() {
  const [m, setM] = useState(12);
  const [n, setN] = useState(9);
  const d = m - n;
  const score = ropeScore(m, n);
  const plot = Array.from({ length: 2 * RANGE + 1 }, (_, i) => ({ d: i - RANGE, v: ropeScore(RANGE, RANGE - (i - RANGE)) }));
  const lo = Math.min(...plot.map((p) => p.v));
  const hi = Math.max(...plot.map((p) => p.v));
  const W = 560;
  const H = 120;
  const sx = (dd: number) => 10 + ((dd + RANGE) / (2 * RANGE)) * (W - 20);
  const sy = (v: number) => 10 + (1 - (v - lo) / (hi - lo || 1)) * (H - 20);
  const shiftBoth = (by: number) => {
    setM((x) => Math.max(0, Math.min(79, x + by)));
    setN((x) => Math.max(0, Math.min(79, x + by)));
  };
  return (
    <FigureFrame
      id="c5-rope"
      title="Position as rotation"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="A head's query and key are split into pairs of numbers, drawn here as arrows. Before they meet, each arrow is rotated by (position × a pair-specific speed): the first pair turns fastest, the last barely at all. Both words are turned by their own positions, but their score depends only on how far apart they are. Move the two words together and the score does not change."
    >
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
        <Slider label="Query position" value={m} min={0} max={79} step={1} digits={0} labelWidth="w-28" onChange={setM} />
        <Slider label="Key position" value={n} min={0} max={79} step={1} digits={0} labelWidth="w-28" onChange={setN} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Move both words together">
        <FigButton onClick={() => shiftBoth(-5)}>Both 5 earlier</FigButton>
        <FigButton onClick={() => shiftBoth(5)}>Both 5 later</FigButton>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: PAIRS }, (_, j) => {
          const q = rot(Q[j], m * FREQ[j]);
          const k = rot(K[j], n * FREQ[j]);
          const c = 46;
          const r = 36;
          return (
            <div key={j} className="rounded-md bg-surface-2 p-2 text-center">
              <svg viewBox="0 0 92 92" className="mx-auto w-24" role="img" aria-label={`Pair ${j}: the query arrow and the key arrow after rotation`}>
                <circle cx={c} cy={c} r={r} className="fill-card stroke-border" />
                <path d={`M${c} ${c} L${c + q[0] * r * 0.85} ${c - q[1] * r * 0.85}`} strokeWidth={2} className="stroke-info dark:stroke-info-bright" />
                <path d={`M${c} ${c} L${c + k[0] * r * 0.85} ${c - k[1] * r * 0.85}`} strokeWidth={2} className="stroke-warning dark:stroke-warning-solid" />
              </svg>
              <p className="text-[11px] text-ink-soft">
                Pair {j}: turns {fmt(FREQ[j], FREQ[j] < 0.01 ? 4 : 2)} rad per position, one full turn per {fmt((2 * Math.PI) / FREQ[j], 0)} positions
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-1 text-[12px] text-ink-soft">
        <span className="font-semibold text-info dark:text-info-bright">Blue</span> is the query arrow, <span className="font-semibold text-warning dark:text-warning-solid">orange</span> the key arrow.
      </p>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="mt-3 w-full" role="img" aria-label="Score of the query against the key as a function of the distance between them">
        <line x1={10} x2={W - 10} y1={sy(0)} y2={sy(0)} className="stroke-border" />
        <polyline points={plot.map((p) => `${sx(p.d)},${sy(p.v)}`).join(" ")} fill="none" strokeWidth={1.6} className="stroke-ink-soft" />
        {Math.abs(d) <= RANGE ? <circle cx={sx(d)} cy={sy(score)} r={5} className="fill-warning dark:fill-warning-solid" /> : null}
        <text x={sx(0)} y={H + 12} textAnchor="middle" className="fill-ink-soft text-[10px]">
          distance 0
        </text>
        <text x={12} y={H + 12} className="fill-ink-soft text-[10px]">
          key {RANGE} after query
        </text>
        <text x={W - 12} y={H + 12} textAnchor="end" className="fill-ink-soft text-[10px]">
          key {RANGE} before query
        </text>
      </svg>
      <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="rope-readout">
        The query is {Math.abs(d)} {Math.abs(d) === 1 ? "position" : "positions"} {d >= 0 ? "after" : "before"} the key. Score: <span className="font-mono" data-testid="rope-score">{fmt(score, 3)}</span>.
      </p>
    </FigureFrame>
  );
}

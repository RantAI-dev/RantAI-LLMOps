"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

type M = { a: number; b: number; c: number; d: number };
const ID: M = { a: 1, b: 0, c: 0, d: 1 };
const PRESETS: Record<string, M> = {
  start: { a: 1, b: 0.5, c: -0.3, d: 1 },
  rotate: { a: 0.87, b: -0.5, c: 0.5, d: 0.87 },
  shear: { a: 1, b: 0.8, c: 0, d: 1 },
  flatten: { a: 1, b: 0.5, c: 2, d: 1 },
  reset: ID,
};

const R = 3;

/** A 2 x 2 matrix acting on the plane: the grid stretches, turns, shears or collapses, but its lines stay straight. */
export default function A1Space() {
  const [m, setM] = useState<M>(PRESETS.start);
  const [name, setName] = useState<string | null>("start");
  const set = (k: keyof M, v: number) => {
    setName(null);
    setM((cur) => ({ ...cur, [k]: v }));
  };
  const load = (k: string) => {
    setName(k);
    setM(PRESETS[k]);
  };
  const map = (x: number, y: number): [number, number] => [m.a * x + m.b * y, -(m.c * x + m.d * y)];
  const det = m.a * m.d - m.b * m.c;
  const lines: { key: string; p: [number, number]; q: [number, number]; axis: boolean }[] = [];
  for (let i = -R; i <= R; i++) {
    lines.push({ key: `v${i}`, p: map(i, -R), q: map(i, R), axis: i === 0 });
    lines.push({ key: `h${i}`, p: map(-R, i), q: map(R, i), axis: i === 0 });
  }
  const sq = [map(0, 0), map(1, 0), map(1, 1), map(0, 1)].map((p) => p.join(",")).join(" ");
  const e1 = map(1, 0);
  const e2 = map(0, 1);
  const flat = Math.abs(det) < 0.02;

  return (
    <FigureFrame
      id="a1-space"
      title="What a matrix does to space"
      tag="Computed live"
      caption="Change the four numbers and watch the grid. A matrix can stretch, rotate, shear or flatten the plane, but it never bends a straight line. That is why a pile of matrices on their own can never produce a curved boundary, and why the next lesson is about the ingredient that can."
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <svg viewBox="-4.5 -4.5 9 9" role="img" aria-label="The unit square and grid after the matrix is applied" className="aspect-square w-full max-w-[320px] rounded-md border border-hairline bg-background">
          <defs>
            <clipPath id="a1s-clip">
              <rect x="-4.5" y="-4.5" width="9" height="9" />
            </clipPath>
            <marker id="a1s-e1" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="fill-info" />
            </marker>
            <marker id="a1s-e2" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="fill-success" />
            </marker>
          </defs>
          <g clipPath="url(#a1s-clip)">
            {lines.map((l) => (
              <line key={l.key} x1={l.p[0]} y1={l.p[1]} x2={l.q[0]} y2={l.q[1]} className={l.axis ? "stroke-ink-faint" : "stroke-border"} strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
            ))}
            <polygon points={sq} className="fill-info stroke-info" fillOpacity="0.2" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <line x1="0" y1="0" x2={e1[0]} y2={e1[1]} className="stroke-info" strokeWidth="2.4" vectorEffect="non-scaling-stroke" markerEnd="url(#a1s-e1)" />
            <line x1="0" y1="0" x2={e2[0]} y2={e2[1]} className="stroke-success" strokeWidth="2.4" vectorEffect="non-scaling-stroke" markerEnd="url(#a1s-e2)" />
          </g>
        </svg>
        <div className="space-y-2">
          <div className="inline-block rounded-md bg-surface-2 px-3 py-2 text-ink" aria-label="The matrix" data-testid="space-matrix">
            <div className="grid grid-cols-2 gap-x-6 text-[11px] leading-4">
              <span className="font-medium text-info">column 1: where e₁ lands</span>
              <span className="font-medium text-success">column 2: where e₂ lands</span>
            </div>
            <div className="mt-1 grid grid-cols-2 gap-x-6 font-mono text-[13px] leading-6">
              <span>{fmt(m.a)}</span>
              <span>{fmt(m.b)}</span>
              <span>{fmt(m.c)}</span>
              <span>{fmt(m.d)}</span>
            </div>
          </div>
          <Slider label="a" value={m.a} min={-2} max={2} step={0.05} onChange={(v) => set("a", v)} labelWidth="w-6" />
          <Slider label="b" value={m.b} min={-2} max={2} step={0.05} onChange={(v) => set("b", v)} labelWidth="w-6" />
          <Slider label="c" value={m.c} min={-2} max={2} step={0.05} onChange={(v) => set("c", v)} labelWidth="w-6" />
          <Slider label="d" value={m.d} min={-2} max={2} step={0.05} onChange={(v) => set("d", v)} labelWidth="w-6" />
          <div className="flex flex-wrap gap-1.5 pt-1">
            <FigButton pressed={name === "rotate"} onClick={() => load("rotate")}>
              Rotation
            </FigButton>
            <FigButton pressed={name === "shear"} onClick={() => load("shear")}>
              Shear
            </FigButton>
            <FigButton pressed={name === "flatten"} onClick={() => load("flatten")}>
              Flatten
            </FigButton>
            <FigButton pressed={name === "reset"} onClick={() => load("reset")}>
              Identity
            </FigButton>
          </div>
          <p className="text-[13px] text-ink" aria-live="polite" data-testid="space-readout">
            Areas are scaled by <span className="font-mono font-semibold">{fmt(Math.abs(det))}</span>
            {flat ? <span className="text-danger">. The plane has been flattened onto a line.</span> : det < 0 ? <span className="text-ink-soft"> (and flipped over).</span> : <span>.</span>}
          </p>
        </div>
      </div>
    </FigureFrame>
  );
}

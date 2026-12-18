"use client";

import { useState } from "react";

import { fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const M = [
  [0.5, -1.0, 0.3, 0.8, -0.4, 1.1],
  [-0.7, 0.9, 1.2, -0.2, 0.6, -0.5],
  [1.0, 0.4, -0.9, 0.5, 0.2, 0.7],
  [0.3, -0.6, 0.8, -1.1, 1.0, 0.1],
];
const X = [1.0, -0.5, 0.8, 1.2, -1.0, 0.6];
const OUT = M.map((row) => row.reduce((s, v, j) => s + v * X[j], 0));

const CW = 52;
const RH = 38;
const MX = 20;
const MY = 44;
const VX = MX + 6 * CW + 44;
const OX = VX + 56 + 64;

const tint = (v: number) => (v >= 0 ? "fill-info" : "fill-danger");

/** A 4 x 6 matrix times a vector of six: pick a row to see the one dot product that produces its output number. */
export default function A1Matmul() {
  const [row, setRow] = useState(0);
  const terms = M[row].map((v, j) => `${fmt(v, 1)}×${fmt(X[j], 1)}`);
  return (
    <FigureFrame
      id="a1-matmul"
      title="A matrix is a stack of dot products"
      tag="Computed live"
      caption="Multiplying a matrix by a vector means taking one dot product per row. Four rows go in and four numbers come out, and those four numbers are what the next layer receives. Real matrices have thousands of rows and columns, and nothing about the operation changes."
    >
      <svg viewBox="0 0 560 215" role="img" aria-label="A 4 by 6 matrix times a vector of six numbers" className="w-full">
        <text x={MX} y="22" className="fill-ink text-[14px] font-semibold">
          W (4 × 6)
        </text>
        <text x={VX} y="22" className="fill-ink text-[14px] font-semibold">
          x (6)
        </text>
        <text x={OX} y="22" className="fill-ink text-[14px] font-semibold">
          W x (4)
        </text>
        {M.map((r, i) => (
          <g
            key={i}
            role="button"
            tabIndex={0}
            aria-label={`Row ${i + 1} of the matrix`}
            aria-pressed={row === i}
            onMouseEnter={() => setRow(i)}
            onFocus={() => setRow(i)}
            onClick={() => setRow(i)}
            className="cursor-pointer outline-none focus-visible:[&>rect:first-child]:stroke-ink"
          >
            <rect x={MX - 4} y={MY + i * RH - 3} width={6 * CW + 4} height={RH - 2} rx="5" fill="none" className={row === i ? "stroke-ink" : "stroke-transparent"} strokeWidth="2" />
            {r.map((v, j) => (
              <g key={j} opacity={row === i ? 1 : 0.55}>
                <rect x={MX + j * CW} y={MY + i * RH} width={CW - 4} height={RH - 8} rx="3" className={tint(v)} fillOpacity={0.12 + 0.5 * (Math.abs(v) / 1.2)} />
                <text x={MX + j * CW + (CW - 4) / 2} y={MY + i * RH + (RH - 8) / 2 + 4} textAnchor="middle" className="fill-ink font-mono text-[13px]">
                  {fmt(v, 1)}
                </text>
              </g>
            ))}
            <rect x={OX} y={MY + i * RH} width="72" height={RH - 8} rx="3" className={row === i ? "fill-primary-soft stroke-ink" : "fill-surface-2"} />
            <text x={OX + 36} y={MY + i * RH + (RH - 8) / 2 + 4} textAnchor="middle" className="fill-ink font-mono text-[14px] font-semibold">
              {fmt(OUT[i], 2)}
            </text>
          </g>
        ))}
        {X.map((v, j) => {
          const h = (4 * RH - 8) / 6;
          return (
            <g key={j}>
              <rect x={VX} y={MY + j * (h + 1.6)} width="56" height={h} rx="3" className="fill-surface-2" />
              <text x={VX + 28} y={MY + j * (h + 1.6) + h / 2 + 4} textAnchor="middle" className="fill-ink font-mono text-[13px]">
                {fmt(v, 1)}
              </text>
            </g>
          );
        })}
        <path d={`M ${VX + 62} 120 L ${OX - 8} 120`} className="stroke-ink-faint" strokeWidth="1.5" markerEnd="url(#a1m-arrow)" fill="none" />
        <defs>
          <marker id="a1m-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0 0 L10 5 L0 10 z" className="fill-ink-faint" />
          </marker>
        </defs>
      </svg>
      <p className="mt-1 rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] leading-6 text-ink" aria-live="polite" data-testid="matmul-readout">
        row {row + 1} · x = {terms.join(" + ")} = <span className="font-semibold">{fmt(OUT[row], 3)}</span>
      </p>
      <p className="mt-1 text-[13px] text-ink-soft">Hover, focus or click a row of W.</p>
    </FigureFrame>
  );
}

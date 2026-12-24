"use client";

import { useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { scoreMatrixMB, tiledMB } from "@/modules/learn/lib/serving";

const F = { w: 480, h: 260, l: 56, r: 14, t: 14, b: 40 };
const lg = Math.log10;
const mb = (v: number) => (v >= 1000 ? `${fmt(v / 1000, v >= 10000 ? 0 : 1)} GB` : v >= 10 ? `${fmt(v, 0)} MB` : `${fmt(v, 2)} MB`);
const ctxLabel = (c: number) => (c >= 1024 ? `${fmt(c / 1024, 0)}k` : String(c));

/** The score matrix written out against one tile at a time: memory held for one head (lesson E7). */
export default function E7Flash() {
  const [n, setN] = useState(8192);
  const [tile, setTile] = useState(128);
  const pts = Array.from({ length: 80 }, (_, i) => {
    const N = Math.max(128, Math.round((n * (i + 1)) / 80));
    return { N, naive: scoreMatrixMB(N), tiled: tiledMB(N, tile) };
  });
  const yLo = 10 ** Math.floor(lg(Math.min(...pts.map((p) => p.tiled))));
  const yHi = Math.max(1, pts[pts.length - 1].naive) * 1.6;
  const X = (v: number) => F.l + ((v - 128) / (n - 128 || 1)) * (F.w - F.l - F.r);
  const Y = (v: number) => F.h - F.b - ((lg(v) - lg(yLo)) / (lg(yHi) - lg(yLo))) * (F.h - F.t - F.b);
  const line = (key: "naive" | "tiled") => pts.map((p) => `${X(p.N).toFixed(1)},${Y(p[key]).toFixed(1)}`).join(" ");
  const yTicks: number[] = [];
  for (let e = Math.ceil(lg(yLo)); 10 ** e <= yHi; e++) yTicks.push(10 ** e);
  const last = pts[pts.length - 1];
  const ratio = last.naive / last.tiled;
  const tiles = 4;
  const side = 150;
  const ts = side / tiles;
  return (
    <FigureFrame
      id="e7-flash"
      title="The matrix that is never written down"
      tag="Computed live"
      caption="Attention's score matrix is $N\times N$. Writing it out and reading it back is more memory traffic than the whole rest of the layer, and at long context it does not fit anywhere useful. **Tiling** computes it a block at a time and keeps a running softmax, so the matrix exists only inside the processor's own cache."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="context" value={n} min={256} max={65536} step={256} digits={0} onChange={setN} labelWidth="w-16" />
          <Slider label="tile" value={tile} min={32} max={512} step={32} digits={0} onChange={setTile} labelWidth="w-16" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div>
            <svg viewBox={`0 0 ${F.w} ${F.h}`} role="img" aria-label="Memory held for one head against context length, with and without tiling" className="w-full">
              {yTicks.map((v) => (
                <g key={v}>
                  <line x1={F.l} x2={F.w - F.r} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeDasharray="3 3" />
                  <text x={F.l - 6} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
                    {v >= 1000 ? v.toLocaleString("en-US") : String(+v.toPrecision(2))}
                  </text>
                </g>
              ))}
              {[0.25, 0.5, 0.75, 1].map((f) => (
                <text key={f} x={X(128 + f * (n - 128))} y={F.h - F.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
                  {ctxLabel(Math.round(128 + f * (n - 128)))}
                </text>
              ))}
              <text x={(F.l + F.w - F.r) / 2} y={F.h - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">
                tokens
              </text>
              <text x={F.l} y={F.t - 3} className="fill-ink-soft text-[10px]">
                MB held for one head (log scale)
              </text>
              <polyline points={line("naive")} fill="none" strokeWidth="2" className="stroke-danger" />
              <polyline points={line("tiled")} fill="none" strokeWidth="2" className="stroke-success" />
            </svg>
            <p className="flex flex-wrap gap-x-4 text-[11px] text-ink-soft">
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-danger align-middle" />
                the whole score matrix
              </span>
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-success align-middle" />
                one tile + running max and sum
              </span>
            </p>
          </div>
          <div>
            <p className="mb-1.5 text-[12px] font-semibold text-ink">one tile at a time</p>
            <svg viewBox={`0 0 ${side} ${side}`} role="img" aria-label="A causal score matrix cut into tiles, one of them highlighted" className="w-[150px]">
              {Array.from({ length: tiles * tiles }, (_, c) => {
                const i = Math.floor(c / tiles);
                const j = c % tiles;
                if (j > i) return null;
                return <rect key={c} x={j * ts} y={i * ts} width={ts - 2} height={ts - 2} className={i === 2 && j === 1 ? "fill-warning stroke-warning" : "fill-surface-2 stroke-border"} />;
              })}
            </svg>
            <p className="mt-1 text-[11px] font-semibold text-warning">only the highlighted block is ever materialised</p>
            <p className="mt-2 text-[12px] leading-5 text-ink" aria-live="polite" data-testid="flash-readout">
              {`at ${ctxLabel(n)} tokens: the square, ${mb(last.naive)} per head; one tile, ${mb(last.tiled)} — ${ratio >= 1.5 ? `${fmt(ratio, ratio >= 100 ? 0 : 1)}× smaller` : "about the same"}`}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

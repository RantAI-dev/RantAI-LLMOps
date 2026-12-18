"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Select, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { mix, useThemeColors, type Palette } from "@/modules/learn/figures/use-theme-colors";
import { lowRank } from "@/modules/learn/lib/lowrank";

type Which = "wq" | "wo" | "wGate";
const MATRICES: { id: Which; label: string; rows: number; cols: number }[] = [
  { id: "wq", label: "query", rows: 32, cols: 32 },
  { id: "wo", label: "output", rows: 32, cols: 32 },
  { id: "wGate", label: "MLP gate", rows: 32, cols: 64 },
];

function paintMatrix(canvas: HTMLCanvasElement | null, M: ArrayLike<number>, rows: number, cols: number, peak: number, pal: Palette) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const neutral = mix(pal.card, pal.ink, 0.06);
  const img = ctx.createImageData(cols, rows);
  for (let k = 0; k < rows * cols; k++) {
    const t = Math.max(-1, Math.min(1, M[k] / peak));
    const c = t >= 0 ? mix(neutral, pal.warning, t) : mix(neutral, pal.info, -t);
    img.data[k * 4] = c[0];
    img.data[k * 4 + 1] = c[1];
    img.data[k * 4 + 2] = c[2];
    img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function Panel({ title, M, rows, cols, peak, pal, testId }: { title: string; M: ArrayLike<number>; rows: number; cols: number; peak: number; pal: Palette; testId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => paintMatrix(ref.current, M, rows, cols, peak, pal), [M, rows, cols, peak, pal]);
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[12px] font-semibold text-ink">{title}</p>
      <canvas
        ref={ref}
        width={cols}
        height={rows}
        data-testid={testId}
        role="img"
        aria-label={`${title} (${rows} by ${cols})`}
        style={{ imageRendering: "pixelated", aspectRatio: `${cols} / ${rows}` }}
        className="w-full rounded border border-border"
      />
    </div>
  );
}

/** A real weight matrix of the course's model next to its best rank-r approximation and what that missed (lesson D3). */
export default function D3Lora() {
  const [rank, setRank] = useState(4);
  const [which, setWhich] = useState<Which>("wq");
  const pal = useThemeColors();
  const spec = MATRICES.find((m) => m.id === which)!;
  const M = PARAMS.layers[0][which];
  const lr = useMemo(() => lowRank(M, spec.rows, spec.cols, rank), [M, spec, rank]);
  const missing = useMemo(() => Float64Array.from(M, (v, i) => v - lr.approx[i]), [M, lr]);
  const peak = useMemo(() => M.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9), [M]);
  return (
    <FigureFrame
      id="d3-lora"
      title="A low-rank update to a real matrix"
      tag="Computed live"
      caption="The left panel is an actual weight matrix from this course's model. The middle is a rank-r approximation of it, built here by orthogonal iteration; the right is what rank-r missed. Move the rank and watch the trade."
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Slider label="rank" value={rank} min={1} max={16} step={1} digits={0} onChange={setRank} labelWidth="w-10" />
          <Select label="matrix" value={which} options={MATRICES.map((m) => ({ id: m.id, label: m.label }))} onChange={setWhich} labelWidth="w-14" />
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Panel title="the matrix" M={M} rows={spec.rows} cols={spec.cols} peak={peak} pal={pal} testId="lora-matrix" />
          <Panel title={`rank ${lr.rank} of it`} M={lr.approx} rows={spec.rows} cols={spec.cols} peak={peak} pal={pal} testId="lora-approx" />
          <Panel title="what is missing" M={missing} rows={spec.rows} cols={spec.cols} peak={peak} pal={pal} testId="lora-missing" />
        </div>
        <p className="text-[13px] text-ink" aria-live="polite" data-testid="lora-readout">
          rank {lr.rank} keeps {fmt(100 * lr.kept, 1)} % of the matrix, in {lr.params.toLocaleString("en-US")} numbers instead of {lr.full.toLocaleString("en-US")}, {fmt((100 * lr.params) / lr.full, 0)} % of the storage
        </p>
        <p className="text-[11px] text-ink-soft">orange and blue are the two signs; near white is near zero. All three panels share one colour scale. The matrix is from layer 1 of the model; it is {spec.rows} × {spec.cols}.</p>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useMemo, useState } from "react";

import { FigButton, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { GRID_FORMATS, GRID_INFO, editBlock, gridCurve, realBlock, type GridFormat } from "@/modules/learn/lib/quant";

const pct = (v: number) => `${(100 * v).toFixed(v < 0.1 && v > 0 ? 1 : 0)} %`;
const NOTES = [
  "The edit is smaller than half a step of this grid, so the edited weights round back to exactly where they were.",
  "The block kept its scales: only the addressed weights moved, each to the nearest step of the old grid.",
  "Re-encoding the block whole fitted it better than the old grid could — and moved block-mates nobody asked about.",
];
const FMT_CLASS: Record<GridFormat, string> = { Q8_0: "stroke-success", Q6_K: "stroke-info", Q4_K: "stroke-warning" };

/** An edit written back into a quantised block: how much of it survives (lesson W4). */
export default function W4Grid() {
  const [fmt, setFmt] = useState<GridFormat>("Q4_K");
  const [delta, setDelta] = useState(-0.1);
  const [k, setK] = useState(1);
  const [outlier, setOutlier] = useState(4);
  const [seed, setSeed] = useState(1);
  const e = useMemo(() => editBlock(fmt, realBlock(40 + seed, outlier), k, delta, 60 + seed), [fmt, k, outlier, seed, delta]);
  const curve = useMemo(() => gridCurve(k, outlier), [k, outlier]);
  const info = GRID_INFO[fmt];
  let amax = 1e-9;
  for (let i = 0; i < 256; i++) amax = Math.max(amax, Math.abs(e.cur[i] - e.orig[i]));
  const tint = (v: number) => `color-mix(in oklab, ${v >= 0 ? "var(--info)" : "var(--danger)"} ${Math.round(Math.min(1, Math.abs(v) / amax) * 85)}%, var(--card))`;
  const G = 150;
  const grid = (title: string, val: (i: number) => number, id: string) => (
    <div>
      <p className="mb-1 text-[11px] text-ink">{title}</p>
      <svg viewBox="0 0 160 160" width={G} height={G} role="img" aria-label={title} data-testid={id}>
        {Array.from({ length: 256 }, (_, i) => (
          <rect key={i} x={(i % 16) * 10} y={Math.floor(i / 16) * 10} width={10} height={10} style={{ fill: tint(val(i)) }} />
        ))}
        {e.idx.map((i) => (
          <rect key={i} x={(i % 16) * 10 + 0.7} y={Math.floor(i / 16) * 10 + 0.7} width={8.6} height={8.6} fill="none" className="stroke-warning" strokeWidth={1.4} />
        ))}
      </svg>
    </div>
  );
  const rows: [string, string, boolean][] = [
    ["bytes per 256 weights", String(info.bytes), false],
    ["bits per weight", String(info.bpw), false],
    ["weights asked to move", String(e.idx.length), false],
    ["weights that moved", String(e.moved), false],
    ["written back by", e.kept ? "its own grid" : "re-encoding whole", false],
    ["miss (asked, not landed)", pct(e.miss), e.miss > 0.5],
    ["collateral (landed, not asked)", pct(e.coll), false],
  ];
  const sgn = (v: number) => (v >= 0 ? "+" : "−") + Math.abs(Math.round(v * 100)) + " %";
  return (
    <FigureFrame
      id="w4-grid"
      title="An edit, written back into a quantised block: how much of it survives"
      tag="Computed live"
      caption="One block of 256 weights, stored in a simplified Q8_0, Q6_K or Q4_K layout, edited and written back."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="type" value={fmt} options={GRID_FORMATS.map((f) => ({ id: f, label: f }))} onChange={setFmt} labelWidth="w-20" />
          <Slider label="edit δ" value={delta} min={-0.5} max={0.5} step={0.01} onChange={setDelta} labelWidth="w-28" format={sgn} />
          <Slider label="weights edited" value={k} min={1} max={32} step={1} digits={0} onChange={setK} labelWidth="w-28" />
          <Slider label="largest weight" value={outlier} min={2} max={12} step={0.5} digits={1} onChange={setOutlier} labelWidth="w-28" format={(v) => `${v} σ`} />
          <div>
            <FigButton onClick={() => setSeed(seed + 1)}>Another block</FigButton>
          </div>
        </div>
        <div className="grid items-start gap-5 md:grid-cols-[auto_minmax(0,1fr)]">
          <div>
            <div className="flex gap-4">
              {grid("asked for: W′ − W", (i) => e.cur[i] - e.orig[i], "w4-asked")}
              {grid("landed: Q(W′) − W", (i) => e.back[i] - e.orig[i], "w4-landed")}
            </div>
            <p className="mt-1.5 max-w-[340px] text-[10px] leading-4 text-ink-soft">outlined: the weights the edit addressed · colour: movement, same scale in both</p>
          </div>
          <div className="space-y-1.5 text-[12px]" data-testid="w4-readout">
            <p className="text-[12px] font-semibold text-ink">{`${fmt} — ${info.what}`}</p>
            {rows.map(([a, b, bad]) => (
              <div key={a} className="flex max-w-[360px] justify-between gap-3">
                <span className="text-ink-soft">{a}</span>
                <span className="font-mono" style={{ color: bad ? "var(--danger)" : "var(--ink)" }}>{b}</span>
              </div>
            ))}
            <p className="max-w-[360px] pt-1 text-[11px] leading-4 text-ink-soft" data-testid="w4-note">{e.miss > 0.9 ? NOTES[0] : e.kept ? NOTES[1] : NOTES[2]}</p>
          </div>
        </div>
        <LinePlot
          frame={{ w: 640, h: 230, l: 46, r: 150, t: 16, b: 38 }}
          x={[0, 0.5]}
          y={[0, 1.06]}
          xTicks={[0, 0.1, 0.2, 0.3, 0.4, 0.5]}
          yTicks={[0, 0.25, 0.5, 0.75, 1]}
          xFormat={(v) => `${Math.round(v * 100)} %`}
          yFormat={(v) => (v === 0 ? "" : `${Math.round(v * 100)} %`)}
          xLabel="size of the edit |δ|"
          yLabel="share of the edit lost"
          label="Share of the edit lost against its size, for three block types"
          series={[
            ...GRID_FORMATS.map((f) => ({ points: curve[f].map((p) => [p.d, p.miss] as [number, number]), className: FMT_CLASS[f], width: 2 })),
            { points: curve[fmt].map((p) => [p.d, Math.min(1, p.coll)] as [number, number]), className: FMT_CLASS[fmt], dash: "5 4", width: 2 },
          ]}
        >
          {(sc) => (
            <g>
              <line x1={sc.X(Math.abs(delta))} x2={sc.X(Math.abs(delta))} y1={sc.Y(0)} y2={sc.Y(1.06)} className="stroke-ink" strokeDasharray="2 3" />
              {GRID_FORMATS.map((f, i) => (
                <g key={f}>
                  <line x1={sc.X(0.5) + 14} x2={sc.X(0.5) + 30} y1={sc.Y(1) + 8 + i * 15} y2={sc.Y(1) + 8 + i * 15} className={FMT_CLASS[f]} strokeWidth={2} />
                  <text x={sc.X(0.5) + 35} y={sc.Y(1) + 11.5 + i * 15} className="fill-ink-soft text-[10px]">{`${f} miss`}</text>
                </g>
              ))}
              <line x1={sc.X(0.5) + 14} x2={sc.X(0.5) + 30} y1={sc.Y(1) + 53} y2={sc.Y(1) + 53} className={FMT_CLASS[fmt]} strokeWidth={2} strokeDasharray="5 4" />
              <text x={sc.X(0.5) + 35} y={sc.Y(1) + 56.5} className="fill-ink-soft text-[10px]">{`${fmt} collateral`}</text>
            </g>
          )}
        </LinePlot>
      </div>
    </FigureFrame>
  );
}

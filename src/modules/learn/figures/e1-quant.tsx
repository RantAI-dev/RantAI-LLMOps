"use client";

import { useMemo, useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { QUANT_WIDTHS, quantBlock, quantSweep } from "@/modules/learn/lib/quant";

const LEN = 256;
const GATE = PARAMS.layers[0].wGate; // 32 rows of 64 weights (layer 1's MLP gate matrix)

/** 256 consecutive real weights, starting at the chosen row. */
export const weightsFromRow = (row: number): Float32Array => Float32Array.from({ length: LEN }, (_, i) => GATE[(row * 64 + i) % GATE.length]);

function Trace({ series, w, h, hi, blocks, label }: { series: { v: ArrayLike<number>; cls: string; sw?: number }[]; w: number; h: number; hi: number; blocks: number; label: string }) {
  const X = (i: number) => (i / (LEN - 1)) * w;
  const Y = (v: number) => h / 2 - (v / hi) * (h / 2 - 3);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="w-full rounded border border-border bg-surface-2/40">
      {Array.from({ length: Math.ceil(LEN / blocks) }, (_, b) => (
        <line key={b} x1={X(b * blocks)} x2={X(b * blocks)} y1={0} y2={h} className="stroke-border" strokeDasharray="2 3" />
      ))}
      <line x1={0} x2={w} y1={h / 2} y2={h / 2} className="stroke-ink-faint" />
      {series.map((s, k) => (
        <polyline key={k} fill="none" strokeWidth={s.sw ?? 1.4} strokeLinejoin="round" className={s.cls} points={Array.from({ length: LEN }, (_, i) => `${X(i).toFixed(1)},${Y(s.v[i]).toFixed(1)}`).join(" ")} />
      ))}
    </svg>
  );
}

/** A stretch of the course's own weights stored in few bits, block by block, with the error measured (lesson E1). */
export default function E1Quant() {
  const [bits, setBits] = useState(4);
  const [block, setBlock] = useState(32);
  const [row, setRow] = useState(7);
  const weights = useMemo(() => weightsFromRow(row), [row]);
  const q = useMemo(() => quantBlock(weights, bits, block), [weights, bits, block]);
  const sweep = useMemo(() => quantSweep(weights, block), [weights, block]);
  const err = useMemo(() => Float32Array.from(weights, (v, i) => v - q.out[i]), [weights, q]);
  const hi = useMemo(() => weights.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9) * 1.1, [weights]);
  return (
    <FigureFrame
      id="e1-quant"
      title="A stretch of real weights, stored in a few bits"
      tag="Computed live"
      caption="256 real weights from this course's model (four consecutive rows of one matrix), quantised here and now. The weights are cut into blocks of 32; each block keeps a **minimum and a step size** and stores every weight as a small integer count of steps. The error is measured against the original, not asserted."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-3">
          <Slider label="bits" value={bits} min={2} max={8} step={1} digits={0} onChange={setBits} labelWidth="w-10" />
          <Slider label="block" value={block} min={8} max={128} step={8} digits={0} onChange={setBlock} labelWidth="w-12" />
          <Slider label="which row" value={row} min={0} max={31} step={1} digits={0} onChange={setRow} labelWidth="w-20" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-2">
            <p className="text-[12px] text-ink-soft">
              <span className="font-semibold text-ink">grey: the weights</span> · <span className="font-semibold text-warning">amber: what {bits} bits can represent</span> (dashed lines mark the blocks)
            </p>
            <Trace series={[{ v: weights, cls: "stroke-ink-faint", sw: 3.4 }, { v: q.out, cls: "stroke-warning", sw: 1.2 }]} w={520} h={130} hi={hi} blocks={block} label="The weights and their quantised values" />
            <p className="text-[12px] text-danger dark:text-danger-solid">the error, magnified {fmt(1.1 / 0.3, 1)}×</p>
            <Trace series={[{ v: err, cls: "stroke-danger" }]} w={520} h={90} hi={hi * 0.3} blocks={block} label="The rounding error of each weight" />
          </div>
          <div>
            <p className="mb-1 text-[12px] font-semibold text-ink">cost and error at each width</p>
            <table className="w-full text-[12px]" data-testid="quant-table">
              <thead>
                <tr className="text-left text-ink-soft">
                  <th className="pb-1 font-medium">width</th>
                  <th className="pb-1" />
                  <th className="pb-1 text-right font-medium">error</th>
                  <th className="pb-1 text-right font-medium">bits/weight</th>
                </tr>
              </thead>
              <tbody>
                {QUANT_WIDTHS.map((b, i) => {
                  const e = sweep[i];
                  const on = b === bits;
                  return (
                    <tr key={b} className={on ? "text-ink" : "text-ink-soft"}>
                      <td className={`py-1 ${on ? "font-semibold" : ""}`}>{b} bit</td>
                      <td className="py-1 pr-2">
                        <span className={`block h-2.5 rounded-sm ${on ? "bg-warning" : "bg-purple/50"}`} style={{ width: `${Math.max(2, Math.min(1, e.relative / 0.4) * 70)}px` }} />
                      </td>
                      <td className="py-1 text-right font-mono">{fmt(100 * e.relative, 1)}&nbsp;%</td>
                      <td className="py-1 text-right font-mono">{fmt(e.bpw, 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] leading-5 text-ink-soft">The width table uses the block size on the slider. A block&apos;s two 16-bit numbers are counted in the bits per weight.</p>
          </div>
        </div>
        <p className="text-[13px] text-ink" aria-live="polite" data-testid="quant-readout">
          {`relative error ${fmt(100 * q.relative, 2)}\u00a0% · ${fmt(q.bpw, 2)} bits per weight including the block header`}
        </p>
      </div>
    </FigureFrame>
  );
}

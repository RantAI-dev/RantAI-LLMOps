"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { attainable, decodeBound, ridgePoint, roofOps } from "@/modules/learn/lib/serving";

const F = { w: 520, h: 300, l: 56, r: 16, t: 14, b: 40 };
const X_RANGE: [number, number] = [0.05, 4000];
const TONES: Record<string, string> = { decode: "fill-danger", prefill: "fill-success", attn: "fill-purple", matmul: "fill-info" };
const lg = (v: number) => Math.log10(v);

/** The roof of a machine: a slope set by memory bandwidth, then a ceiling set by arithmetic, and where decoding sits (lesson E6). */
export default function E6Roof() {
  const [peak, setPeak] = useState(460.8);
  const [bw, setBw] = useState(38.4);
  const [batch, setBatch] = useState(1);
  const [bits, setBits] = useState<4 | 8 | 16>(4);
  const ridge = ridgePoint(peak, bw);
  const ops = roofOps(batch, bits).map((o) => ({ ...o, att: attainable(peak, bw, o.intensity) }));
  const yMin = Math.min(peak / 400, ...ops.map((o) => o.att)) * 0.6;
  const yMax = peak * 1.6;
  const X = (v: number) => F.l + ((lg(Math.min(Math.max(v, X_RANGE[0]), X_RANGE[1])) - lg(X_RANGE[0])) / (lg(X_RANGE[1]) - lg(X_RANGE[0]))) * (F.w - F.l - F.r);
  const Y = (v: number) => F.h - F.b - ((lg(v) - lg(yMin)) / (lg(yMax) - lg(yMin))) * (F.h - F.t - F.b);
  const roof = [X_RANGE[0], Math.min(Math.max(ridge, X_RANGE[0]), X_RANGE[1]), X_RANGE[1]].map((x) => `${X(x).toFixed(1)},${Y(Math.min(peak, x * bw)).toFixed(1)}`).join(" ");
  const xTicks = [0.1, 1, 10, 100, 1000];
  const yTicks = [0.01, 0.1, 1, 10, 100, 1000].filter((v) => v >= yMin && v <= yMax);
  const tokens4b = decodeBound(bw, 4e9, bits);
  return (
    <FigureFrame
      id="e6-roof"
      title="The roofline, and where decoding sits on it"
      tag="Computed live"
      caption="Every operation has an **arithmetic intensity**: how many floating-point operations it does (a multiply-add counts as two) per byte it reads. Below the machine's ridge point the memory system is the limit and the processor idles; above it, the processor is the limit. Decoding one token — one multiply-add, two FLOPs, per weight read — sits far to the left, which is why a quantised model is faster even though it does the same arithmetic."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="peak GFLOP/s" value={peak} min={10} max={2000} step={0.2} digits={1} onChange={setPeak} labelWidth="w-28" />
          <Slider label="GB/s" value={bw} min={2} max={400} step={0.2} digits={1} onChange={setBw} labelWidth="w-28" />
          <Slider label="batch (users)" value={batch} min={1} max={32} step={1} digits={0} onChange={setBatch} labelWidth="w-28" />
          <div className="flex items-center gap-1.5" role="group" aria-label="weights">
            <span className="w-28 text-[13px] text-ink-soft">weights</span>
            {([4, 8, 16] as const).map((b) => (
              <FigButton key={b} pressed={bits === b} onClick={() => setBits(b)}>
                {b}-bit
              </FigButton>
            ))}
          </div>
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <svg viewBox={`0 0 ${F.w} ${F.h}`} role="img" aria-label="Attainable speed against arithmetic intensity, with the machine's roof" className="w-full">
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={F.l} x2={F.w - F.r} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeDasharray="3 3" />
                <text x={F.l - 6} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
                  {v >= 1000 ? `${v / 1000}T` : v}
                </text>
              </g>
            ))}
            {xTicks.map((v) => (
              <g key={v}>
                <line x1={X(v)} x2={X(v)} y1={F.t} y2={F.h - F.b} className="stroke-border" strokeDasharray="3 3" />
                <text x={X(v)} y={F.h - F.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
                  {v}
                </text>
              </g>
            ))}
            <text x={(F.l + F.w - F.r) / 2} y={F.h - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">
              arithmetic intensity (FLOP per byte)
            </text>
            <text x={F.l} y={F.t - 3} className="fill-ink-soft text-[10px]">
              attainable GFLOP/s
            </text>
            <line x1={X(ridge)} x2={X(ridge)} y1={Y(Math.min(peak, ridge * bw))} y2={F.h - F.b} className="stroke-ink-faint" strokeDasharray="4 3" data-testid="roof-ridge-line" />
            <polyline points={roof} fill="none" strokeWidth="2.4" className="stroke-warning" />
            {ops.map((o) => (
              <circle key={o.id} cx={X(o.intensity)} cy={Y(o.att)} r="5" className={TONES[o.id]} />
            ))}
          </svg>
          <div>
            <table className="w-full text-[12px]" data-testid="roof-table">
              <thead>
                <tr className="text-left text-ink-soft">
                  <th className="pb-1 font-medium">operation</th>
                  <th className="pb-1 text-right font-medium">FLOP/byte</th>
                  <th className="pb-1 text-right font-medium">GFLOP/s</th>
                </tr>
              </thead>
              <tbody>
                {ops.map((o) => (
                  <tr key={o.id} className="align-top">
                    <td className="py-1 pr-2 text-ink">
                      <span className={`mr-1.5 inline-block size-2 rounded-full ${TONES[o.id].replace("fill-", "bg-")}`} />
                      {o.name}
                      <span className="block text-[11px] text-ink-soft">{o.intensity >= ridge ? "compute-bound" : "memory-bound"}</span>
                    </td>
                    <td className="py-1 text-right font-mono text-ink">{o.intensity >= 10 ? fmt(o.intensity, 0) : fmt(o.intensity, 2)}</td>
                    <td className="py-1 text-right font-mono text-ink">{o.att >= 100 ? fmt(o.att, 0) : fmt(o.att, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[13px] text-ink" aria-live="polite" data-testid="roof-readout">
              {`ridge point = ${fmt(peak, 1)} ÷ ${fmt(bw, 1)} = ${fmt(ridge, 2)} FLOP per byte`}
            </p>
            <p className="mt-1 text-[12px] text-ink-soft" data-testid="roof-decode">
              {`A 4-billion-parameter model at ${bits} bits per weight reads ${fmt((4e9 * bits) / 8 / 1e9, 1)} GB per token, so one stream cannot decode faster than ${fmt(tokens4b, 1)} tokens/s here.`}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

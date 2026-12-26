"use client";

import { useRef, useState } from "react";

import { Seg, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CHIPS, GPUS, bytesH, count, dur, fusion, sci } from "@/modules/learn/lib/systems";

const DURATION = 6;
const LW = 520;
const LANE = 30;
const RW = 420;
const RH = 300;
const RB = { l: 50, r: 14, t: 24, b: 40 };
/** Top-left corner of the key inside the roofline plot (lower right, under the flat roof). */
const KEY_X = 262;
const KEY_Y = 222;
const lg = Math.log10;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A chain of elementwise operations, one kernel each or fused into one, and where each lands on the roofline (lesson S2). */
export default function S2Fuse() {
  const [ops, setOps] = useState(4);
  const [lgN, setLgN] = useState(27);
  const [gpu, setGpu] = useState<"A100" | "H100">("H100");
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const g = GPUS[gpu];
  const chip = CHIPS[gpu];
  const F = fusion(ops, 2 ** lgN, g);
  const now = (tl.t / DURATION) * F.unfusedTime;
  const X = (t: number) => (t / F.unfusedTime) * (LW - 2);
  const fdone = clamp(now / F.fusedTime, 0, 1);
  const ridge = g.bf16 / g.bw;
  const px = (v: number) => RB.l + ((lg(v) - lg(0.05)) / (lg(3000) - lg(0.05))) * (RW - RB.l - RB.r);
  const yHi = (g.bf16 / 1e12) * 2;
  const py = (v: number) => RH - RB.b - ((lg(v) - lg(0.1)) / (lg(yHi) - lg(0.1))) * (RH - RB.t - RB.b);
  const att = (ai: number) => Math.min(g.bf16, ai * g.bw) / 1e12;
  const led: [string, string][] = [
    ["bytes moved, unfused", bytesH(F.unfusedBytes)],
    ["bytes moved, fused", bytesH(F.fusedBytes)],
    ["time, unfused", dur(F.unfusedTime)],
    ["time, fused", dur(F.fusedTime)],
    ["FLOPs (both)", sci(F.fusedFlops)],
    ["speed-up", `${(F.unfusedTime / F.fusedTime).toFixed(1)}×`],
  ];
  return (
    <FigureFrame
      id="s2-fuse"
      title="One kernel or many: the bytes decide"
      tag="Computed live"
      caption="Every unfused elementwise kernel reads its input from HBM and writes its output back, a fraction of a FLOP per byte, far left on the roofline, so the GPU waits on memory. Fused, the chain reads once and writes once, the intermediates live in registers, and the same arithmetic finishes in a fraction of the time. Play it: the timeline runs at the unfused chain's speed."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="ops in the chain" value={ops} min={1} max={8} step={1} digits={0} onChange={setOps} labelWidth="w-32" />
          <Slider label="elements" value={lgN} min={16} max={30} step={1} digits={0} format={(v) => count(2 ** v)} onChange={setLgN} labelWidth="w-32" />
          <Seg label="GPU" value={gpu} onChange={setGpu} options={[{ id: "A100", label: "A100" }, { id: "H100", label: "H100" }]} labelWidth="w-32" />
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-[11px]">
              <div className="rounded-lg bg-surface-2 p-2.5">
                <p className="text-[11.5px] font-semibold text-ink">on chip (fast)</p>
                <p className="text-ink-soft">{`${chip.sms} SMs × ${chip.smem / 1e3} KB shared = ${bytesH(chip.sms * chip.smem)}`}</p>
                <p className="text-ink-soft">{`+ ${bytesH(chip.l2).replace(".0 ", " ")} L2, shared by all SMs`}</p>
              </div>
              <div className="rounded-lg bg-surface-2 p-2.5">
                <p className="text-[11.5px] font-semibold text-ink">HBM (GPU main memory)</p>
                <p className="text-ink-soft">{`${bytesH(g.mem)} at ${(g.bw / 1e12).toFixed(2)} TB/s`}</p>
              </div>
            </div>
            <svg viewBox={`0 0 ${LW} ${2 * LANE + 78}`} role="img" aria-label="Time lanes: the unfused chain as one kernel per operation, and the fused kernel" className="w-full" data-testid="s2-lanes">
              <text x={0} y={11} className="fill-ink text-[10.5px]">{`unfused: ${F.kernels.length} kernel${F.kernels.length > 1 ? "s" : ""}, each a round trip to HBM`}</text>
              {F.kernels.map((k, i) => {
                const x0 = X(k.start);
                const x1 = X(k.start + k.time);
                const done = clamp((now - k.start) / k.time, 0, 1);
                return (
                  <g key={i}>
                    <rect x={x0} y={18} width={Math.max(1, x1 - x0 - 2)} height={LANE} className="fill-surface-2" />
                    <rect x={x0} y={18} width={Math.max(0, (x1 - x0 - 2) * done)} height={LANE} className={i % 2 ? "fill-purple" : "fill-info"} opacity={0.85} />
                    {x1 - x0 > 42 ? <text x={(x0 + x1) / 2} y={18 + LANE / 2 + 3.5} textAnchor="middle" className="fill-ink text-[9.5px]">{k.name}</text> : null}
                  </g>
                );
              })}
              <text x={0} y={LANE + 38} className="fill-ink text-[10.5px]">fused: one kernel, intermediates stay on chip</text>
              <rect x={0} y={LANE + 45} width={Math.max(2, X(F.fusedTime))} height={LANE} className="fill-surface-2" />
              <rect x={0} y={LANE + 45} width={Math.max(0, X(F.fusedTime) * fdone)} height={LANE} className="fill-primary" />
              {fdone >= 1 ? <text x={Math.min(X(F.fusedTime) + 8, LW - 4)} y={LANE + 45 + LANE / 2 + 3.5} textAnchor={X(F.fusedTime) + 120 > LW ? "end" : "start"} className="fill-primary text-[10.5px] font-semibold">{`done at ${dur(F.fusedTime)}`}</text> : null}
              <line x1={X(now)} x2={X(now)} y1={14} y2={LANE + 45 + LANE + 4} className="stroke-ink" strokeWidth={1.2} />
              <text x={0} y={2 * LANE + 66} className="fill-ink-soft font-mono text-[9.5px]">0</text>
              <text x={LW - 2} y={2 * LANE + 66} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{dur(F.unfusedTime)}</text>
            </svg>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]" data-testid="s2-ledger">
              {led.map(([k, v], i) => (
                <div key={k} className="flex justify-between gap-2">
                  <span className="text-ink-soft">{k}</span>
                  <span className={`shrink-0 whitespace-nowrap text-right font-mono ${i === 5 ? "font-bold text-primary" : "text-ink"}`}>{v}</span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <svg data-roof-svg viewBox={`0 0 ${RW} ${RH}`} role="img" aria-label="The roofline of the chosen GPU on log axes, with each unfused kernel, the fused kernel and a large matrix product" className="w-full">
              <text x={RW - RB.r} y={RB.t - 9} textAnchor="end" className="fill-ink-soft text-[9.5px]">{`ridge ${ridge.toFixed(0)} FLOP/B`}</text>
              {[0.1, 1, 10, 100, 1000].map((v) => (
                <g key={v}>
                  <line x1={px(v)} x2={px(v)} y1={RB.t} y2={RH - RB.b} className="stroke-border" opacity={0.6} />
                  <text x={px(v)} y={RH - RB.b + 13} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{v}</text>
                  {py(v) > RB.t && py(v) < RH - RB.b ? (
                    <>
                      <line x1={RB.l} x2={RW - RB.r} y1={py(v)} y2={py(v)} className="stroke-border" opacity={0.6} />
                      <text x={RB.l - 6} y={py(v) + 3.5} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{v}</text>
                    </>
                  ) : null}
                </g>
              ))}
              <rect x={RB.l} y={RB.t} width={RW - RB.l - RB.r} height={RH - RB.t - RB.b} fill="none" className="stroke-ink-faint" />
              <text x={(RB.l + RW - RB.r) / 2} y={RH - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">FLOPs per byte moved</text>
              <text x={RB.l} y={RB.t - 9} className="fill-ink-soft text-[10px]">TFLOP/s</text>
              <path data-roof-line fill="none" strokeWidth={2.2} strokeLinejoin="round" className="stroke-primary" d={`M${px(0.05)},${py(Math.max(0.1, (0.05 * g.bw) / 1e12))} L${px(ridge)},${py(g.bf16 / 1e12)} L${px(3000)},${py(g.bf16 / 1e12)}`} />
              {F.kernels.map((k, i) => (
                <circle key={i} data-roof-marker cx={px(k.ai)} cy={py(att(k.ai))} r={4} className="fill-info" />
              ))}
              <circle data-roof-marker cx={px(F.fusedIntensity)} cy={py(att(F.fusedIntensity))} r={6} className="fill-primary" />
              <circle data-roof-marker cx={px(4096 / 3)} cy={py(att(4096 / 3))} r={5} className="fill-success" />
              {/* The key sits in the empty lower right of the plot: below the flat roof and right of the slope, clear of every marker and of the line */}
              {[
                ["fill-info", "each unfused kernel", 4],
                ["fill-primary", `fused: ${F.fusedIntensity.toFixed(2)} FLOP/B`, 6],
                ["fill-success", "a 4096² matmul, for scale", 5],
              ].map(([cls, txt, r], i) => (
                <g key={cls as string}>
                  <circle cx={KEY_X + 6} cy={KEY_Y + i * 15 - 3.5} r={r as number} className={cls as string} />
                  <text data-roof-label={txt as string} x={KEY_X + 16} y={KEY_Y + i * 15} className={`${cls as string} text-[10px]`}>{txt as string}</text>
                </g>
              ))}
            </svg>
          </div>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
        <p className="text-[11px] leading-5 text-ink-soft">Times are the roofline model, max(FLOPs ÷ peak, bytes ÷ bandwidth), plus about 4 µs to launch each kernel. Real kernels land a little below the roof; the ratio between the two lanes is what carries over.</p>
      </div>
    </FigureFrame>
  );
}

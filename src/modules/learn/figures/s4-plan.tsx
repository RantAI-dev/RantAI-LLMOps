"use client";

import { useMemo, useRef, useState } from "react";

import { Seg, Slider, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { SEQ, bubbleFormula, bytesH, comma, count, parallelPlan, pipeline, type Schedule } from "@/modules/learn/lib/systems";

const DURATION = 8;
const GW = 720;
const pct = (v: number, d = 1) => `${(100 * v).toFixed(d)}%`;
const opts = <T extends string>(vals: readonly T[]) => vals.map((v) => ({ id: v, label: v }));

/** A parallelism planner: memory and traffic per GPU for a DP x TP x PP split, and the pipeline schedule (lesson S4). */
export default function S4Plan() {
  const [lgN, setLgN] = useState(Math.log10(70e9));
  const [dp, setDp] = useState("8");
  const [tp, setTp] = useState("4");
  const [pp, setPp] = useState("4");
  const [m, setM] = useState(8);
  const [zero, setZero] = useState("1");
  const [sched, setSched] = useState<Schedule>("1f1b");
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION);
  const N = 10 ** lgN;
  const dpN = Number(dp);
  const tpN = Number(tp);
  const ppN = Number(pp);
  const z = Number(zero) as 0 | 1 | 2 | 3;
  const sim = useMemo(() => pipeline(ppN, m, sched), [ppN, m, sched]);
  const plan = parallelPlan({ N, dp: dpN, tp: tpN, pp: ppN, m, zero: z, sched });
  const gh = (ppN <= 2 ? 30 : ppN <= 4 ? 22 : ppN <= 8 ? 14 : 8) * ppN;
  const rh = gh / ppN;
  const GX = 52;
  const gw = GW - GX - 2;
  const now = (tl.t / DURATION) * sim.T;
  const X = (u: number) => GX + (u / sim.T) * gw;
  const cap = 80e9;
  const smax = Math.max(plan.total, cap) * 1.04;
  const mem: [string, number, string][] = [
    ["weights", plan.weights, "bg-info"],
    ["gradients", plan.gradients, "bg-purple"],
    ["optimiser state", plan.optimiser, "bg-warning"],
    [`activations ×${plan.inflight} in flight`, plan.activations, "bg-danger"],
  ];
  const comm: [string, number, string][] = [
    ["data parallel (gradients)", plan.dpBytes, "bg-info"],
    ["tensor parallel (activations)", plan.tpBytes, "bg-purple"],
    ["pipeline (stage edges)", plan.ppBytes, "bg-primary"],
  ];
  const cmax = Math.max(...comm.map((q) => q[1]), 1);
  const fits = plan.total <= cap * 0.92;
  const warn = !fits
    ? "Does not fit on an 80 GB GPU: shard more (ZeRO, TP, PP) or hold fewer micro-batches in flight."
    : tpN > 8
      ? "TP above 8 crosses the node boundary; its all-reduces would run over the slower network."
      : sim.bubble > 0.25
        ? `${pct(sim.bubble, 0)} of the time is bubble. More micro-batches, or fewer stages, would shrink it.`
        : "Fits, and the bubble is modest. TP stays inside one 8-GPU node.";
  return (
    <FigureFrame
      id="s4-plan"
      title="A parallelism planner"
      tag="Computed live"
      caption="Choose how to split a training step over DP × TP × PP GPUs. The bars show the memory each device holds and what it must send per step; the timeline is the pipeline schedule, simulated pass by pass: the pale cells are the bubble, time a stage spends waiting for its neighbours. Play it to watch micro-batches flow down the stages and back."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="model" value={lgN} min={9} max={12} step={0.05} format={(v) => count(10 ** v)} onChange={setLgN} labelWidth="w-28" />
          <Slider label="micro-batches" value={m} min={1} max={32} step={1} digits={0} onChange={setM} labelWidth="w-28" />
          <Seg label="DP" value={dp} onChange={setDp} options={opts(["1", "2", "4", "8", "16", "32", "64"] as const)} labelWidth="w-28" />
          <Seg label="TP" value={tp} onChange={setTp} options={opts(["1", "2", "4", "8"] as const)} labelWidth="w-28" />
          <Seg label="PP" value={pp} onChange={setPp} options={opts(["1", "2", "4", "8", "16"] as const)} labelWidth="w-28" />
          <Seg label="ZeRO stage" value={zero} onChange={setZero} options={opts(["0", "1", "2", "3"] as const)} labelWidth="w-28" />
          <Seg label="schedule" value={sched} onChange={setSched} options={[{ id: "gpipe", label: "GPipe" }, { id: "1f1b", label: "1F1B" }]} labelWidth="w-28" />
        </div>
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[10.5px]">
            <span className="font-semibold text-ink">{`pipeline schedule, ${ppN} stage${ppN > 1 ? "s" : ""} × ${m} micro-batch${m > 1 ? "es" : ""} (${sched === "gpipe" ? "GPipe" : "1F1B"})`}</span>
            <span className="text-primary" data-testid="s4-bubble">{`bubble ${pct(sim.bubble)} · formula (p−1)/(m+p−1) = ${pct(bubbleFormula(ppN, m))}`}</span>
          </div>
          <svg viewBox={`0 0 ${GW} ${gh + 28}`} role="img" aria-label="Pipeline schedule: when each stage runs a forward or backward pass for each micro-batch, and when it idles" className="mt-1 w-full">
            {Array.from({ length: ppN }, (_, i) => (
              <g key={i}>
                <rect x={GX} y={i * rh + 0.5} width={gw} height={rh - 1} className="fill-danger" opacity={0.2} />
                {rh >= 12 || i % 2 === 0 ? <text x={GX - 6} y={i * rh + rh / 2 + 3} textAnchor="end" className="fill-ink-soft" fontSize={rh >= 14 ? 10 : 8.5}>{`stage ${i + 1}`}</text> : null}
              </g>
            ))}
            {sim.ops.map((o, i) => {
              const x0 = X(o.start);
              const x1 = X(o.end);
              const y = o.stage * rh;
              const f = Math.max(0, Math.min(1, (now - o.start) / (o.end - o.start)));
              return (
                <g key={i}>
                  <rect x={x0} y={y + 1} width={Math.max(0, x1 - x0 - 0.6)} height={rh - 2} className={`fill-surface-2 ${o.k === "F" ? "stroke-info" : "stroke-purple"}`} strokeOpacity={0.5} strokeWidth={1} />
                  {f > 0 ? <rect x={x0} y={y + 1} width={(x1 - x0 - 0.6) * f} height={rh - 2} className={o.k === "F" ? "fill-info" : "fill-purple"} opacity={0.95} /> : null}
                  {x1 - x0 > 14 && rh >= 14 && f > 0 ? <text x={(x0 + x1) / 2} y={y + rh / 2 + 3} textAnchor="middle" className="fill-background font-mono text-[9px]">{o.j + 1}</text> : null}
                  <title>{`stage ${o.stage + 1}, ${o.k === "F" ? "forward" : "backward"} of micro-batch ${o.j + 1}`}</title>
                </g>
              );
            })}
            <line x1={X(now)} x2={X(now)} y1={-2} y2={gh + 3} className="stroke-ink" strokeWidth={1.2} />
            <g className="text-[9.5px]">
              <rect x={GX} y={gh + 13} width={9} height={9} className="fill-info" />
              <text x={GX + 14} y={gh + 21} className="fill-ink-soft">forward</text>
              <rect x={GX + 70} y={gh + 13} width={9} height={9} className="fill-purple" />
              <text x={GX + 84} y={gh + 21} className="fill-ink-soft">backward</text>
              <rect x={GX + 150} y={gh + 13} width={9} height={9} className="fill-danger" opacity={0.3} />
              <text x={GX + 164} y={gh + 21} className="fill-ink-soft">bubble (idle)</text>
            </g>
          </svg>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          <div className="space-y-1.5">
            <p className="text-[12px] font-semibold text-ink">{`memory per GPU (${comma(plan.gpus)} GPUs)`}</p>
            <div className="relative">
              <div className="flex h-4 w-full overflow-hidden rounded-sm bg-surface-2">
                {mem.map(([k, b, cls]) => (
                  <span key={k} className={cls} style={{ width: `${(100 * b) / smax}%` }} />
                ))}
              </div>
              <span className="absolute -top-1 -bottom-1 border-l-2 border-dashed border-ink" style={{ left: `${(100 * cap) / smax}%` }} />
            </div>
            <p className="text-right text-[9.5px] text-ink" style={{ paddingRight: `${100 - (100 * cap) / smax}%` }}>80 GB card</p>
            {mem.map(([k, b, cls]) => (
              <div key={k} className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="text-ink-soft"><span className={`mr-1.5 inline-block size-2 rounded-sm ${cls}`} />{k}</span>
                <span className="font-mono text-ink">{bytesH(b)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-hairline pt-1 text-[11.5px]">
              <span className="text-ink-soft">total</span>
              <span className={`font-mono font-bold ${fits ? "text-success" : "text-danger"}`} data-testid="s4-total">{bytesH(plan.total)}</span>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-ink">sent per GPU per step</p>
            {comm.map(([k, b, cls]) => (
              <div key={k}>
                <div className="flex justify-between text-[11px]">
                  <span className="text-ink-soft">{k}</span>
                  <span className="font-mono text-ink">{bytesH(b)}</span>
                </div>
                <div className="mt-0.5 h-2 bg-surface-2">
                  <div className={`h-full ${cls}`} style={{ width: `${(100 * b) / cmax}%` }} />
                </div>
              </div>
            ))}
            <p className="text-[10.5px] leading-4 text-ink-soft">{z >= 3 ? "ZeRO-3 gathers every layer's weights before using them: 1.5× the traffic of plain data parallel." : "Data parallel all-reduces the gradients once per step; it overlaps with the backward pass."}</p>
          </div>
          <div className="space-y-1">
            <p className="text-[12px] font-semibold text-ink">what this plan does</p>
            {(
              [
                ["GPUs", comma(plan.gpus)],
                ["tokens per step", count(plan.tokensPerStep)],
                ["layers per stage", `${Math.ceil(plan.layers / ppN)} of ${plan.layers}`],
                ["parameters per GPU", count(N / (tpN * ppN) / (z >= 3 ? dpN : 1))],
                ["pipeline bubble", pct(sim.bubble)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between text-[11.5px]">
                <span className="text-ink-soft">{k}</span>
                <span className="font-mono text-ink">{v}</span>
              </div>
            ))}
            <p className={`pt-1 text-[11px] leading-4 ${fits && sim.bubble <= 0.25 ? "text-success" : "text-ink-soft"}`}>{warn}</p>
          </div>
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
        <p className="text-[11px] leading-5 text-ink-soft">{`Mixed-precision AdamW (16 bytes per parameter). One micro-batch is one ${SEQ.toLocaleString("en-GB")}-token sequence; the shape is Llama 2's real configuration at 7B, 13B and 70B and N ≈ 12·L·d² elsewhere. Activations after Korthikanti et al. (2022), without sequence parallelism, with FlashAttention.`}</p>
      </div>
    </FigureFrame>
  );
}

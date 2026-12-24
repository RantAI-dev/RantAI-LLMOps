"use client";

import { useState } from "react";

import { Check, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { GPUS, bytesH, comma, count, dur, sci, trainingCost, type GpuId, type Optimiser, type Precision } from "@/modules/learn/lib/systems";

const TONE: Record<string, string> = { info: "bg-info", purple: "bg-purple", success: "bg-success", warning: "bg-warning", ink: "bg-ink", danger: "bg-danger" };
const pct = (v: number, d = 0) => `${(100 * v).toFixed(d)}%`;

function Tile({ cap, big, sub, tone, testid }: { cap: string; big: string; sub: string; tone: string; testid: string }) {
  return (
    <div className="relative overflow-hidden rounded-lg bg-surface-2 py-2.5 pl-4 pr-3">
      <span className={`absolute inset-y-0 left-0 w-1 ${tone}`} />
      <p className="text-[11px] text-ink-soft">{cap}</p>
      <p className="font-mono text-[19px] font-bold leading-7 text-ink" data-testid={testid}>{big}</p>
      <p className="text-[10.5px] leading-4 text-ink-soft">{sub}</p>
    </div>
  );
}

/** What one training run costs: FLOPs, GPU-days and the memory the model's state takes before sharding (lesson S1). */
export default function S1Cost() {
  const [lgN, setLgN] = useState(Math.log10(7e9));
  const [lgD, setLgD] = useState(Math.log10(2e12));
  const [prec, setPrec] = useState<Precision>("mixed");
  const [opt, setOpt] = useState<Optimiser>("adamw");
  const [gpu, setGpu] = useState<GpuId>("H100");
  const [mfu, setMfu] = useState(0.4);
  const [lgK, setLgK] = useState(10);
  const [ckpt, setCkpt] = useState(false);
  const N = 10 ** lgN;
  const D = 10 ** lgD;
  const K = 2 ** lgK;
  const g = GPUS[gpu];
  const c = trainingCost({ N, D, prec, opt, gpu, mfu, gpus: K, ckpt });
  const rows = [...c.parts.map((p) => ({ k: p.k, b: p.b as number | null, total: p.b * N, tone: p.tone })), { k: ckpt ? "activations, checkpointed (1 seq)" : "activations (1 sequence)", b: null, total: c.activations, tone: "danger" as const }];
  const scale = Math.max(c.total, g.mem);
  return (
    <FigureFrame
      id="s1-cost"
      title="What one training run costs"
      tag="Computed live"
      caption="Compute is 6ND: two FLOPs per parameter per token forward, four backward. Time is that divided by what the GPUs actually deliver, peak times MFU times how many. Memory is counted per parameter before a single activation is stored: mixed-precision AdamW holds 16 bytes for every weight."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="parameters N" value={lgN} min={8} max={12} step={0.05} format={(v) => count(10 ** v)} onChange={setLgN} labelWidth="w-32" />
          <Slider label="tokens D" value={lgD} min={9} max={13.5} step={0.05} format={(v) => count(10 ** v)} onChange={setLgD} labelWidth="w-32" />
          <Seg label="precision" value={prec} onChange={setPrec} options={[{ id: "fp32", label: "fp32" }, { id: "mixed", label: "bf16 + fp32 master" }]} labelWidth="w-32" />
          <Seg label="optimiser" value={opt} onChange={setOpt} options={[{ id: "adamw", label: "AdamW" }, { id: "sgdm", label: "SGD + momentum" }, { id: "sgd", label: "plain SGD" }]} labelWidth="w-32" />
          <Seg label="GPU" value={gpu} onChange={setGpu} options={(Object.keys(GPUS) as GpuId[]).map((id) => ({ id, label: id }))} labelWidth="w-32" />
          <Slider label="MFU" value={mfu} min={0.1} max={0.7} step={0.01} format={(v) => pct(v)} onChange={setMfu} labelWidth="w-32" />
          <Slider label="GPUs" value={lgK} min={0} max={14} step={1} digits={0} format={(v) => comma(2 ** v)} onChange={setLgK} labelWidth="w-32" />
          <Check label="activation checkpointing" checked={ckpt} onChange={setCkpt} />
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <div className="space-y-2.5">
            <Tile cap="training compute = 6 × N × D" big={`${sci(c.flops)} FLOPs`} sub={`attention adds ${pct(c.attnShare, c.attnShare < 0.1 ? 1 : 0)} at 4k · ${c.layers} layers × ${comma(c.width)}${c.shapeName ? ` (${c.shapeName})` : ""}`} tone="bg-primary" testid="s1-flops" />
            <Tile cap={`GPU-time on ${g.name} at ${pct(mfu)} MFU`} big={`${comma(c.gpuDays)} GPU-days`} sub={`${comma(c.tokensPerGpuPerSecond)} tokens/s per GPU · peak ${comma(c.peak / 1e12)} TFLOP/s`} tone="bg-info" testid="s1-gpudays" />
            <Tile cap={`wall clock on ${comma(K)} GPUs`} big={dur(c.wallSeconds)} sub={`${(D / N).toFixed(D / N >= 10 ? 0 : 1)} tokens/param · Chinchilla's rule of thumb ≈ 20; the fitted law says more (S6)`} tone="bg-success" testid="s1-wall" />
          </div>
          <div className="space-y-2">
            <p className="text-[12.5px] font-semibold text-ink">{`memory before sharding: ${c.bytesPerParam} bytes per parameter + activations`}</p>
            <div className="relative">
              <div className="flex h-5 w-full overflow-hidden rounded-sm bg-surface-2">
                {rows.map((r, i) => (
                  <span key={i} className={TONE[r.tone]} style={{ width: `${(100 * r.total) / scale}%` }} title={`${r.k}: ${bytesH(r.total)}`} />
                ))}
              </div>
              <span className="absolute -top-1 bottom-[-4px] border-l-2 border-dashed border-ink" style={{ left: `${(100 * g.mem) / scale}%` }} />
            </div>
            <p className={`text-[10.5px] text-ink ${g.mem / scale > 0.6 ? "text-right" : ""}`} style={g.mem / scale > 0.6 ? { paddingRight: `${100 - (100 * g.mem) / scale}%` } : { paddingLeft: `${(100 * g.mem) / scale}%` }}>{`one ${g.name}: ${bytesH(g.mem)}`}</p>
            <table className="w-full text-[12px]" data-testid="s1-memory">
              <thead>
                <tr className="text-[10px] text-ink-soft">
                  <th className="text-left font-normal" />
                  <th className="text-right font-normal">per parameter</th>
                  <th className="text-right font-normal">total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-0.5 text-ink"><span className={`mr-2 inline-block size-2.5 rounded-sm align-middle ${TONE[r.tone]}`} />{r.k}</td>
                    <td className="text-right font-mono text-ink-soft">{r.b == null ? "—" : `${r.b} B`}</td>
                    <td className="text-right font-mono text-ink">{bytesH(r.total)}</td>
                  </tr>
                ))}
                <tr className="border-t border-hairline">
                  <td className="py-0.5 pl-[18px] font-semibold text-ink">total</td>
                  <td />
                  <td className="text-right font-mono font-bold text-ink" data-testid="s1-total">{bytesH(c.total)}</td>
                </tr>
              </tbody>
            </table>
            <p className={`text-[12px] ${c.gpusNeeded <= 1 ? "text-success" : "text-ink-soft"}`} data-testid="s1-fit">
              {c.gpusNeeded <= 1 ? `Fits on one ${g.name}, with ${bytesH(g.mem - c.total)} to spare for larger batches.` : `${c.gpusNeeded} GPUs' worth of memory just to hold this, at 90% usable. No single device can — the state has to be split across GPUs (lesson S4).`}
            </p>
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft">Peak rates are the vendors&apos; dense bf16 (TF32 for fp32 training) figures, not measured here.</p>
      </div>
    </FigureFrame>
  );
}

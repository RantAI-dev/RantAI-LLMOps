"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { deepRun, type DeepCfg } from "@/modules/learn/lib/deep";

const W = 330;
const H = 210;
const PAD = { l: 40, r: 10, t: 12, b: 26 };
const LO = -24;
const HI = 3;

const INITS: { id: DeepCfg["init"]; label: string }[] = [
  { id: "small", label: "N(0, 0.01²)" },
  { id: "xavier", label: "Xavier 1/√n" },
  { id: "he", label: "He √(2/n)" },
];
const NORMS: { id: DeepCfg["norm"]; label: string }[] = [
  { id: "none", label: "none" },
  { id: "layer", label: "LayerNorm" },
  { id: "rms", label: "RMSNorm" },
];

function LogPlot({ title, values, cls }: { title: string; values: number[]; cls: string }) {
  const n = values.length - 1;
  const sx = (i: number) => PAD.l + (i / Math.max(1, n)) * (W - PAD.l - PAD.r);
  const lg = (v: number) => Math.max(LO, Math.min(HI, Math.log10(Math.max(v, 1e-300))));
  const sy = (v: number) => H - PAD.b - ((lg(v) - LO) / (HI - LO)) * (H - PAD.t - PAD.b);
  return (
    <div>
      <p className="mb-1 text-[12px] font-semibold text-ink">{title}</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, on a log scale, for each layer`} className="w-full">
        {[-20, -10, 0].map((e) => (
          <g key={e}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(10 ** e)} y2={sy(10 ** e)} className={e === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={e === 0 ? undefined : "3 3"} />
            <text x={PAD.l - 5} y={sy(10 ** e) + 3} textAnchor="end" className="fill-ink-soft text-[9px]">
              1e{e}
            </text>
          </g>
        ))}
        <polyline fill="none" strokeWidth="2" className={cls} points={values.map((v, i) => `${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(" ")} />
        <text x={PAD.l} y={H - 8} className="fill-ink-soft text-[10px]">
          input
        </text>
        <text x={W - PAD.r} y={H - 8} textAnchor="end" className="fill-ink-soft text-[10px]">
          layer {n}
        </text>
      </svg>
    </div>
  );
}

/** Twenty layers deep, the same random matrices every time, only their scale or the normalisation changed. */
export default function A8Depth() {
  const [cfg, setCfg] = useState<DeepCfg>({ depth: 20, act: "tanh", init: "small", gain: 1, norm: "none" });
  const res = useMemo(() => deepRun(cfg), [cfg]);
  const set = (p: Partial<DeepCfg>) => setCfg((c) => ({ ...c, ...p }));
  const L = cfg.depth;
  return (
    <FigureFrame
      id="a8-depth"
      title="Twenty layers deep: what the initial scale does to every layer"
      tag="Computed live"
      caption="A stack of layers x → act(norm(xW)), 64 units wide, on 128 seeded inputs of unit size, with one seeded gradient then sent back down. The random matrices are identical in every setting and only rescaled, so whatever changes is due to the scale. Too small and the signal and the gradient both shrink by a fixed factor per layer. Too large and tanh saturates. The right scale, or a normalisation layer, keeps both near 1."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <LogPlot title="Size of the activations, by layer" values={res.act} cls="stroke-info" />
        <LogPlot title="Size of the gradient reaching each layer" values={res.grad} cls="stroke-danger" />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-[12px] md:grid-cols-4" aria-live="polite" data-testid="depth-readout">
        <div><dt className="text-ink-soft">activations, layer {L}</dt><dd className="font-mono text-ink">{res.act[L].toExponential(1)}</dd></div>
        <div><dt className="text-ink-soft">gradient, layer 1 input</dt><dd className="font-mono text-ink">{res.grad[0].toExponential(1)}</dd></div>
        <div><dt className="text-ink-soft">weight scale</dt><dd className="font-mono text-ink">{fmt((cfg.init === "small" ? 0.01 : cfg.init === "xavier" ? 1 / 8 : Math.sqrt(2 / 64)) * cfg.gain, 3)}</dd></div>
        <div><dt className="text-ink-soft">saturated units, last layer</dt><dd className="font-mono text-ink">{cfg.act === "tanh" ? `${Math.round(100 * res.sat[L])} %` : "n/a"}</dd></div>
      </dl>
      <div className="mt-3 grid gap-x-8 gap-y-2 md:grid-cols-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Initial scale">
          <span className="w-20 shrink-0 text-[13px] text-ink-soft">Init</span>
          {INITS.map((o) => (
            <FigButton key={o.id} pressed={cfg.init === o.id} onClick={() => set({ init: o.id })}>
              {o.label}
            </FigButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Normalisation">
          <span className="w-20 shrink-0 text-[13px] text-ink-soft">Norm</span>
          {NORMS.map((o) => (
            <FigButton key={o.id} pressed={cfg.norm === o.id} onClick={() => set({ norm: o.id })}>
              {o.label}
            </FigButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Activation">
          <span className="w-20 shrink-0 text-[13px] text-ink-soft">Activation</span>
          {(["tanh", "relu"] as const).map((a) => (
            <FigButton key={a} pressed={cfg.act === a} onClick={() => set({ act: a })}>
              {a === "tanh" ? "tanh" : "ReLU"}
            </FigButton>
          ))}
        </div>
        <Slider label="× gain" value={cfg.gain} min={0.25} max={3} step={0.05} onChange={(gain) => set({ gain })} labelWidth="w-20" />
        <Slider label="Depth" value={cfg.depth} min={4} max={40} step={1} digits={0} onChange={(depth) => set({ depth })} labelWidth="w-20" />
      </div>
    </FigureFrame>
  );
}

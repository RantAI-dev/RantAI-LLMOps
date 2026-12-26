"use client";

import { useMemo, useState } from "react";

import { FigButton, Select } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { NEURON_STATS, neuronTable, rankScale, spearman, type NeuronStatId } from "@/modules/learn/lib/neuron-map";

type Layout = "pca" | "compare" | "strip";
const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "pca", label: "PCA of the write directions" },
  { id: "compare", label: "two statistics (Compare)" },
  { id: "strip", label: "layer × neuron (Heat map)" },
];
const tone = (t: number) => `color-mix(in oklab, var(--warning) ${Math.round(t * 100)}%, var(--info))`;
const W = 560;
const H = 330;
const box = { l: 52, r: 14, t: 30, b: 44 };

/** Every feed-forward neuron of the micro model, read from its weights alone (lesson W1). */
export default function W1Map() {
  const table = useMemo(() => neuronTable(PARAMS), []);
  const ns = table.neurons;
  const byPeak = useMemo(() => ns.map((_, i) => i).sort((a, b) => ns[b].peak - ns[a].peak), [ns]);
  const [layout, setLayout] = useState<Layout>("pca");
  const [colour, setColour] = useState<NeuronStatId>("lens");
  const [rank, setRank] = useState(0);
  const [pick, setPick] = useState(byPeak[0]);
  const stat = NEURON_STATS.find((s) => s.id === colour)!;
  const tones = useMemo(() => rankScale(ns.map(stat.get)), [ns, stat]);
  const fill = (i: number) => (colour === "layer" ? (ns[i].layer ? "var(--purple)" : "var(--info)") : tone(tones[i]));
  const xs = layout === "compare" ? ns.map((n) => n.norm) : ns.map((n) => n.pc[0]);
  const ys = layout === "compare" ? ns.map((n) => n.peak) : ns.map((n) => n.pc[1]);
  const ext = (v: number[]) => {
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const p = (hi - lo) * 0.06 || 1;
    return [lo - p, hi + p] as const;
  };
  const [x0, x1] = ext(xs);
  const [y0, y1] = ext(ys);
  const X = (v: number) => box.l + ((v - x0) / (x1 - x0)) * (W - box.l - box.r);
  const Y = (v: number) => H - box.b - ((v - y0) / (y1 - y0)) * (H - box.t - box.b);
  const ticks = (lo: number, hi: number) => Array.from({ length: 5 }, (_, k) => lo + ((hi - lo) * k) / 4);
  const n = ns[pick];
  const beats = n.peak > n.nullMax;
  const words = [...n.up, ...n.down];
  const zmax = Math.max(5, n.peak, n.nullMax);
  const cellW = (W - box.l - box.r) / 64;
  const rowH = 52;
  const label = (i: number) => `L${ns[i].layer} · neuron ${ns[i].index}: writes up ${ns[i].up.slice(0, 3).map((u) => u.word).join(", ")}; lens peak ${ns[i].peak.toFixed(2)}, null ${ns[i].nullMax.toFixed(2)}`;
  const kv: [string, string][] = [
    ["‖W_down column‖", n.norm.toFixed(3)],
    ["‖gate‖·‖up‖", n.gateUp.toFixed(2)],
    ["excess kurtosis", n.kurt.toFixed(2)],
    ["lens peak |z|", n.peak.toFixed(2)],
    ["null: max of 16 random", n.nullMax.toFixed(2)],
  ];
  return (
    <FigureFrame
      id="w1-map"
      title="Every feed-forward neuron of the micro-model, read from its weights alone"
      tag="Computed live"
      caption="128 neurons — two layers of 64 — of the transformer trained in Track C. Nothing here runs the model."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[1fr_1fr_auto]">
          <Select label="layout" value={layout} options={LAYOUTS} onChange={setLayout} labelWidth="w-16" />
          <Select label="colour by" value={colour} options={NEURON_STATS.map((s) => ({ id: s.id, label: s.label }))} onChange={setColour} labelWidth="w-16" />
          <FigButton
            onClick={() => {
              const r = (rank + 1) % ns.length;
              setRank(r);
              setPick(byPeak[r]);
            }}
          >
            Next neuron by lens peak
          </FigButton>
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-soft">
              <span className="font-semibold text-ink">colour: {stat.label}</span>
              {colour === "layer" ? (
                <span className="flex items-center gap-3">
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: "var(--info)" }} />layer 0</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 align-middle" style={{ background: "var(--purple)" }} />layer 1</span>
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  low
                  <span className="inline-block h-2 w-20 rounded-sm" style={{ background: `linear-gradient(to right, ${tone(0)}, ${tone(1)})` }} />
                  high
                </span>
              )}
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The 128 neurons laid out by a statistic of their weights" className="w-full" data-testid="w1-plot">
              {layout === "strip" ? (
                <g>
                  {ns.map((q, i) => (
                    <rect
                      key={i}
                      x={box.l + q.index * cellW}
                      y={box.t + 16 + q.layer * rowH}
                      width={cellW - 1}
                      height={rowH - 1}
                      style={{ fill: fill(i), cursor: "pointer" }}
                      onClick={() => setPick(i)}
                    >
                      <title>{label(i)}</title>
                    </rect>
                  ))}
                  <rect x={box.l + ns[pick].index * cellW - 1} y={box.t + 16 + ns[pick].layer * rowH - 1} width={cellW + 1} height={rowH + 1} fill="none" className="stroke-ink" strokeWidth={2} />
                  {[0, 1].map((l) => (
                    <text key={l} x={box.l - 8} y={box.t + 16 + l * rowH + rowH / 2 + 4} textAnchor="end" className="fill-ink text-[11px]">{`L${l}`}</text>
                  ))}
                  {[0, 16, 32, 48, 63].map((k) => (
                    <text key={k} x={box.l + (k + 0.5) * cellW} y={box.t + 16 + 2 * rowH + 14} textAnchor="middle" className="fill-ink-soft font-mono text-[10px]">{k}</text>
                  ))}
                  <text x={box.l + (W - box.l - box.r) / 2} y={box.t + 16 + 2 * rowH + 32} textAnchor="middle" className="fill-ink-soft text-[10px]">neuron index within the layer</text>
                  <foreignObject x={box.l} y={box.t + 16 + 2 * rowH + 44} width={W - box.l - box.r} height={70}>
                    <p className="text-[11px] leading-4 text-ink-soft">Neuron 5 of layer 0 and neuron 5 of layer 1 are unrelated: the index is only the order the weights are stored in, so nothing reads down a column. That is why a map can sort each layer by a statistic.</p>
                  </foreignObject>
                </g>
              ) : (
                <g>
                  {ticks(y0, y1).map((v) => (
                    <g key={`y${v}`}>
                      <line x1={box.l} x2={W - box.r} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeDasharray="2 3" />
                      <text x={box.l - 6} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">{v.toFixed(1)}</text>
                    </g>
                  ))}
                  {ticks(x0, x1).map((v) => (
                    <text key={`x${v}`} x={X(v)} y={H - box.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">{v.toFixed(1)}</text>
                  ))}
                  <text x={box.l + (W - box.l - box.r) / 2} y={H - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">
                    {layout === "compare" ? "‖W_down column‖ — how loudly it writes" : `PC1 · ${(100 * table.frac[0]).toFixed(0)} % of the variance of the write directions`}
                  </text>
                  <text x={box.l} y={box.t - 14} className="fill-ink-soft text-[10px]">{layout === "compare" ? "lens peak |z|" : `PC2 · ${(100 * table.frac[1]).toFixed(0)} %`}</text>
                  {layout === "compare" ? (
                    <text x={W - box.r} y={box.t - 14} textAnchor="end" className="fill-ink font-mono text-[11px]">{`Spearman ρ = ${spearman(xs, ys).toFixed(2)}`}</text>
                  ) : null}
                  {ns.map((q, i) =>
                    q.layer === 0 ? (
                      <circle key={i} cx={X(xs[i])} cy={Y(ys[i])} r={4} style={{ fill: fill(i), cursor: "pointer" }} onClick={() => setPick(i)}>
                        <title>{label(i)}</title>
                      </circle>
                    ) : (
                      <rect key={i} x={X(xs[i]) - 3.6} y={Y(ys[i]) - 3.6} width={7.2} height={7.2} style={{ fill: fill(i), cursor: "pointer" }} onClick={() => setPick(i)}>
                        <title>{label(i)}</title>
                      </rect>
                    ),
                  )}
                  <circle cx={X(xs[pick])} cy={Y(ys[pick])} r={8} fill="none" className="stroke-ink" strokeWidth={1.6} />
                </g>
              )}
            </svg>
          </div>
          <div className="space-y-1.5 text-[12px]" data-testid="w1-card">
            <p className="text-[12.5px] font-semibold text-ink" data-testid="w1-pick">{`L${n.layer} · neuron ${n.index}`}</p>
            {kv.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <span className="text-ink-soft">{k}</span>
                <span className="font-mono text-ink">{v}</span>
              </div>
            ))}
            <p className="pt-1 text-[11px] leading-4" style={{ color: beats ? "var(--success)" : "var(--ink-soft)" }} data-testid="w1-null">
              {beats
                ? "Beats its null: a random direction of the same length does not point at words this sharply."
                : "Inside its null: a random direction of the same length points at words as sharply. Read these words as noise."}
            </p>
            <p className="pt-1 text-[11px] text-ink">words it writes up and down (lens z)</p>
            <div className="relative">
              <div className="absolute inset-y-0 rounded-sm bg-surface-2" style={{ left: `${50 - (50 * n.nullMax) / zmax}%`, width: `${(100 * n.nullMax) / zmax}%` }} />
              <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
              {words.map((w, i) => {
                const len = (50 * Math.abs(w.z)) / zmax;
                return (
                  <div key={i} className="relative flex h-[18px] items-center">
                    <span className="w-14 shrink-0 truncate pr-1.5 text-right font-mono text-[10.5px] text-ink">{w.word}</span>
                    <div className="relative h-full flex-1">
                      <div
                        className="absolute top-[4px] h-[10px]"
                        style={{
                          background: w.z > 0 ? "var(--info)" : "var(--purple)",
                          opacity: Math.abs(w.z) <= n.nullMax ? 0.35 : 1,
                          left: w.z > 0 ? "50%" : `${50 - len}%`,
                          width: `${len}%`,
                        }}
                      />
                      <span className="absolute top-0.5 font-mono text-[9.5px] text-ink-soft" style={w.z > 0 ? { left: `calc(${50 + len}% + 4px)` } : { left: "calc(50% + 4px)" }}>
                        {(w.z > 0 ? "+" : "") + w.z.toFixed(1)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

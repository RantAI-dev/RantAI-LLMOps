"use client";

import { useMemo, useState } from "react";

import { Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { GridView, Row } from "@/modules/learn/figures/rl-grid";
import { ACTION_NAMES, START, greedyPolicy, qOf, valueIteration } from "@/modules/learn/lib/rl";

/** Value iteration on the gridworld, one sweep at a time (lesson R1). */
export default function R1Grid() {
  const [k, setK] = useState(6);
  const [g, setG] = useState(0.9);
  const [slip, setSlip] = useState(0.2);
  const [step, setStep] = useState(-0.04);
  const vi = useMemo(() => valueIteration(g, slip, step, 60), [g, slip, step]);
  const Vk = vi.Vs[k];
  const pi = useMemo(() => greedyPolicy(Vk, g, slip, step), [Vk, g, slip, step]);
  const q = [0, 1, 2, 3].map((a) => qOf(Vk, START, a, g, slip, step));
  const best = Math.max(...q);
  const floor = 1e-7;
  const bound: [number, number][] = [];
  const actual: [number, number][] = [];
  for (let j = 1; j <= 60; j++) {
    actual.push([j, Math.log10(Math.max(floor, vi.deltas[j]))]);
    bound.push([j, Math.log10(Math.max(floor, vi.deltas[1] * g ** (j - 1)))]);
  }
  const ymax = Math.log10(Math.max(1.5, vi.deltas[1] * 1.3));
  return (
    <FigureFrame
      id="r1-grid"
      title="Value iteration on a gridworld, one sweep at a time"
      tag="Computed live"
      caption="Each sweep applies the Bellman backup to every cell at once. Value spreads outward from the goal one cell per sweep, the arrows are the greedy policy for the current V, and the plot shows the largest change per sweep falling at least as fast as gamma^k, the contraction that guarantees convergence."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="sweeps" value={k} min={0} max={60} step={1} digits={0} onChange={setK} labelWidth="w-24" />
          <Slider label="γ" value={g} min={0} max={0.99} step={0.01} onChange={setG} labelWidth="w-24" />
          <Slider label="slip" value={slip} min={0} max={0.6} step={0.02} onChange={setSlip} labelWidth="w-24" />
          <Slider label="step reward" value={step} min={-0.5} max={0} step={0.01} onChange={setStep} labelWidth="w-24" />
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">{`V after ${k} sweep${k === 1 ? "" : "s"}, and the greedy policy`}</p>
            <GridView value={(s) => Vk[s]} pi={pi} label={`Value of every cell after ${k} sweeps of value iteration, with the greedy arrow`} />
          </div>
          <div className="space-y-3">
            <div>
              <p className="text-[12.5px] font-semibold text-ink">one Bellman backup at S</p>
              <p className="mb-1.5 font-mono text-[11px] text-ink-soft">{`Q(S,a) = Σ P(s′|S,a) [r + ${g.toFixed(2)}·V${k}(s′)]`}</p>
              <div className="space-y-0.5" data-testid="r1-readout">
                {q.map((v, i) => (
                  <Row key={i} k={ACTION_NAMES[i]} v={(Math.abs(v - best) < 1e-12 ? "max  " : "") + v.toFixed(3)} tone={Math.abs(v - best) < 1e-12 ? "text-primary" : undefined} />
                ))}
                <Row k={`V${k + 1}(S) = max`} v={best.toFixed(3)} strong tone="text-primary" />
              </div>
            </div>
            <LinePlot
              frame={{ w: 420, h: 200, l: 44, r: 12, t: 18, b: 34 }}
              x={[1, 60]}
              y={[-4, ymax]}
              xTicks={[1, 10, 20, 30, 40, 50, 60]}
              yTicks={[-4, -3, -2, -1, 0].filter((v) => v <= ymax)}
              yFormat={(v) => (v >= -2 ? String(+(10 ** v).toPrecision(2)) : `1e${v}`)}
              xLabel="sweep k"
              yLabel="largest change Δk"
              label="Largest change per sweep on a log scale, against the bound gamma to the k minus 1 times the first change"
              series={[
                { points: bound, className: "stroke-ink-faint", dash: "4 3", width: 1.3 },
                { points: actual, className: "stroke-primary", width: 2 },
              ]}
            >
              {(s) =>
                k >= 1 && vi.deltas[k] > 1e-4 ? <circle cx={s.X(k)} cy={s.Y(Math.log10(vi.deltas[k]))} r={4} className="fill-primary" /> : null
              }
            </LinePlot>
            <p className="flex gap-4 text-[11px] text-ink-soft">
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-primary align-middle" />Δk</span>
              <span><span className="mr-1 inline-block w-4 border-t border-dashed border-ink-faint align-middle" />γ^(k−1)·Δ1</span>
            </p>
          </div>
        </div>
        <p className="text-[11.5px] leading-5 text-ink-soft">
          Moves go where intended with probability 1 − slip and slide to either side with slip / 2 each; bumping a wall or the edge leaves you in place. Entering the goal pays +1, the pit −1, every other move pays the step reward.
        </p>
      </div>
    </FigureFrame>
  );
}

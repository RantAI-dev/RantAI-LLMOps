"use client";

import { useMemo, useState } from "react";

import { FigButton, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { GridView, Row } from "@/modules/learn/figures/rl-grid";
import { GH, GW, gridStates, greedyPolicy, isTerminal, policyReturn, tdControl, valueIteration } from "@/modules/learn/lib/rl";

const G = 0.9;
const SLIP = 0.2;
const STEP = -0.04;
const FREE = gridStates().filter((s) => !isTerminal(s));

/** The optimal policy from value iteration and its average return over 4,000 simulated episodes: what a learner could reach at best. */
function reference() {
  const V = valueIteration(G, SLIP, STEP, 200).Vs[200];
  const pi = greedyPolicy(V, G, SLIP, STEP);
  return { pi, ret: policyReturn(pi, SLIP, STEP, 4000, 11) };
}

/** Q-learning and SARSA on the same grid, from experience alone (lesson R2). */
export default function R2QLearn() {
  const [algo, setAlgo] = useState<"q" | "sarsa">("q");
  const [eps, setEps] = useState(0.1);
  const [alpha, setAlpha] = useState(0.3);
  const [episodes, setEpisodes] = useState(50);
  const [seed, setSeed] = useState(7);
  const ref = useMemo(() => reference(), []);
  const res = useMemo(() => tdControl({ algo, alpha, eps, g: G, slip: SLIP, step: STEP, episodes, seed }), [algo, alpha, eps, episodes, seed]);
  const maxQ = (s: number) => Math.max(...res.Q[s]);
  const pi = new Int8Array(GW * GH).fill(-1);
  let agree = 0;
  for (const s of FREE) {
    const q = res.Q[s];
    const hi = Math.max(...q);
    if (hi - Math.min(...q) > 1e-12) pi[s] = q.indexOf(hi);
    if (pi[s] === ref.pi[s]) agree++;
  }
  const ret = res.returns;
  const last = ret.slice(-50);
  const mean = last.length ? last.reduce((p, q) => p + q, 0) / last.length : Number.NaN;
  const ma = ret.map((_, i) => {
    const lo = Math.max(0, i - 9);
    let sm = 0;
    for (let j = lo; j <= i; j++) sm += ret[j];
    return [i + 1, sm / (i - lo + 1)] as [number, number];
  });
  const xmax = Math.max(50, episodes);
  return (
    <FigureFrame
      id="r2-qlearn"
      title="Q-learning on the same grid, from experience alone"
      tag="Computed live"
      caption="The agent never sees the transition probabilities. It acts epsilon-greedily, and after every step moves Q(s,a) a fraction alpha towards r + gamma max Q(s',a') (or, for SARSA, towards r + gamma Q(s',a') with the action it actually takes next). The cells show max Q, the arrows its greedy action, the thin line the last episode's path; the plot is the return of each episode."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="rule" value={algo} onChange={setAlgo} options={[{ id: "q", label: "Q-learning" }, { id: "sarsa", label: "SARSA" }]} labelWidth="w-14" />
          <Slider label="ε" value={eps} min={0} max={0.5} step={0.01} onChange={setEps} labelWidth="w-14" />
          <Slider label="α" value={alpha} min={0.02} max={1} step={0.02} onChange={setAlpha} labelWidth="w-14" />
          <div className="flex flex-wrap items-center gap-1.5">
            <FigButton onClick={() => setEpisodes((e) => Math.min(2000, e + 50))}>Run 50 episodes</FigButton>
            <FigButton onClick={() => setEpisodes(0)}>Reset</FigButton>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New seed</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">{`max Q after ${episodes} episode${episodes === 1 ? "" : "s"}`}</p>
            <GridView value={maxQ} pi={pi} path={episodes ? res.path : null} label={`Largest Q value of every cell after ${episodes} episodes, with the greedy arrow and the last episode's path`} />
          </div>
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-[12.5px] font-semibold text-ink">{algo === "q" ? "Q-learning: the target uses the max over a′" : "SARSA: the target uses the a′ it takes"}</p>
              <div className="space-y-0.5" data-testid="r2-readout">
                <Row k="episodes run" v={String(episodes)} />
                <Row k={`mean return, last ${Math.min(50, ret.length)}`} v={Number.isNaN(mean) ? "–" : mean.toFixed(3)} tone="text-primary" />
                <Row k="optimal policy's mean" v={ref.ret.toFixed(3)} tone="text-success" />
                <Row k="greedy action = optimal" v={`${agree} of ${FREE.length}`} />
              </div>
            </div>
            <LinePlot
              frame={{ w: 420, h: 200, l: 44, r: 12, t: 18, b: 34 }}
              x={[1, xmax]}
              y={[-2, 1.1]}
              xTicks={[1, Math.round(xmax / 4), Math.round(xmax / 2), Math.round((3 * xmax) / 4), xmax]}
              yTicks={[-2, -1, 0, 1]}
              xLabel="episode"
              yLabel="return"
              label="Return of every episode, its average over the last ten, and the optimal policy's average"
              series={[
                { points: [[1, ref.ret], [xmax, ref.ret]], className: "stroke-success", dash: "5 4", width: 1.4 },
                { points: ma, className: "stroke-primary", width: 2 },
              ]}
            >
              {(s) => (
                <g>
                  {ret.map((v, i) => (
                    <circle key={i} cx={s.X(i + 1)} cy={s.Y(Math.max(-2, v))} r={1.6} className="fill-ink-faint" opacity={0.55} />
                  ))}
                  {episodes === 0 ? (
                    <text x={s.X(xmax / 2)} y={s.Y(0.3)} textAnchor="middle" className="fill-ink text-[11px]">
                      Nothing has been learned yet: every Q is zero. Press Run 50 episodes.
                    </text>
                  ) : null}
                </g>
              )}
            </LinePlot>
            <p className="flex flex-wrap gap-4 text-[11px] text-ink-soft">
              <span>· one episode</span>
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-primary align-middle" />mean of last 10</span>
              <span><span className="mr-1 inline-block w-4 border-t border-dashed border-success align-middle" />optimal</span>
            </p>
          </div>
        </div>
        <p className="text-[11.5px] leading-5 text-ink-soft">γ = 0.9, slip 0.2 and step reward −0.04, as in R1&apos;s defaults. Every run is seeded, so the same settings always give the same picture.</p>
      </div>
    </FigureFrame>
  );
}

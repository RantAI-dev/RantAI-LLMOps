"use client";

import { useDeferredValue, useMemo, useState } from "react";

import { Check, FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { Row } from "@/modules/learn/figures/rl-grid";
import { race, raceMeans, type BanditAlg } from "@/modules/learn/lib/rl";

const ALGS: { id: BanditAlg; name: string; stroke: string; fill: string; swatch: string }[] = [
  { id: "eps", name: "ε-greedy", stroke: "stroke-warning", fill: "fill-warning", swatch: "bg-warning" },
  { id: "ucb", name: "UCB1", stroke: "stroke-info", fill: "fill-info", swatch: "bg-info" },
  { id: "ts", name: "Thompson", stroke: "stroke-success", fill: "fill-success", swatch: "bg-success" },
];

/** Three ways to explore, racing on the same five arms (lesson R4). */
export default function R4Race() {
  const [T, setT] = useState(10000);
  const [gap, setGap] = useState(0.2);
  const [eps, setEps] = useState(0.1);
  const [runs, setRuns] = useState(12);
  const [logx, setLogx] = useState(false);
  const [seed, setSeed] = useState(1);
  const dT = useDeferredValue(T);
  const dGap = useDeferredValue(gap);
  const dEps = useDeferredValue(eps);
  const dRuns = useDeferredValue(runs);
  const means = useMemo(() => raceMeans(dGap), [dGap]);
  const out = useMemo(() => ALGS.map((a) => race(a.id, means, dT, dRuns, seed, dEps)), [means, dT, dRuns, seed, dEps]);
  const ymax = Math.max(...out.map((o) => o.hi[o.hi.length - 1][1])) * 1.08;
  const xmap = (t: number) => (logx ? Math.log10(t) : t);
  const keep = (p: [number, number]) => !logx || p[0] > 0;
  const lineOf = (pts: [number, number][]) => pts.filter(keep).map((p) => [xmap(p[0]), p[1]] as [number, number]);
  const first = out[0].mean[1][0];
  const xr: [number, number] = logx ? [Math.log10(first), Math.log10(dT)] : [0, dT];
  const logTicks = [10, 100, 1000, 10000].filter((v) => v >= first && v <= dT).map(Math.log10);
  const linTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * dT));
  const gapMean = means.reduce((p, q) => p + (means[0] - q), 0) / means.length;
  const em = out[0].mean;
  const half = em[Math.floor(em.length / 2)];
  const slope = (em[em.length - 1][1] - half[1]) / Math.max(1, em[em.length - 1][0] - half[0]);
  return (
    <FigureFrame
      id="r4-race"
      title="Three ways to explore, racing on the same five arms"
      tag="Computed live"
      caption="Five win/lose arms; the best pays with probability 0.6 and the next is worse by the gap. Each curve is the mean cumulative regret over the runs, with the band from the 10th to the 90th percentile. Epsilon-greedy keeps exploring at rate epsilon for ever, so its regret grows in a straight line; UCB1 and Thompson sampling explore less as they grow sure, so theirs bend over like log T."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="rounds" value={T} min={1000} max={20000} step={1000} digits={0} format={(v) => `${v / 1000}k`} onChange={setT} labelWidth="w-16" />
          <Slider label="gap" value={gap} min={0.05} max={0.3} step={0.01} onChange={setGap} labelWidth="w-16" />
          <Slider label="ε" value={eps} min={0.01} max={0.3} step={0.01} onChange={setEps} labelWidth="w-16" />
          <Slider label="runs" value={runs} min={4} max={30} step={1} digits={0} onChange={setRuns} labelWidth="w-16" />
          <Check label="log time axis" checked={logx} onChange={setLogx} />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 100)}>New seeds</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,260px)]">
          <LinePlot
            frame={{ w: 520, h: 300, l: 52, r: 12, t: 22, b: 38 }}
            x={xr}
            y={[0, ymax]}
            xTicks={logx ? logTicks : linTicks}
            yTicks={[...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round((f * ymax) / 10) * 10))]}
            xFormat={(v) => (logx ? String(Math.round(10 ** v)) : v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v))}
            xLabel={`round t${logx ? " (log scale)" : ""}`}
            yLabel="cumulative regret"
            label="Mean cumulative regret of ε-greedy, UCB1 and Thompson sampling against the round, with a band from the 10th to the 90th percentile"
            series={out.map((o, i) => ({ points: lineOf(o.mean), className: ALGS[i].stroke, width: 2 }))}
          >
            {(s) => (
              <g>
                {out.map((o, i) => {
                  const lo = o.lo.filter(keep);
                  const hi = o.hi.filter(keep);
                  const pts = [...lo, ...[...hi].reverse()].map((p) => `${s.X(xmap(p[0])).toFixed(1)},${s.Y(Math.min(ymax, p[1])).toFixed(1)}`).join(" ");
                  return <polygon key={i} points={pts} className={ALGS[i].fill} opacity={0.15} />;
                })}
              </g>
            )}
          </LinePlot>
          <div className="space-y-3 text-[12.5px]" data-testid="r4-readout">
            <p className="text-[12.5px] font-semibold text-ink">{`after ${dT.toLocaleString("en-GB")} rounds, mean of ${dRuns} runs`}</p>
            {out.map((o, i) => (
              <div key={i}>
                <p className="flex items-center gap-2 font-semibold text-ink">
                  <span className={`inline-block h-2.5 w-3 rounded-sm ${ALGS[i].swatch}`} />
                  {ALGS[i].name + (ALGS[i].id === "eps" ? ` (ε = ${dEps.toFixed(2)})` : "")}
                </p>
                <Row k="regret" v={o.final.toFixed(1)} strong />
                <Row k="pulls of the best arm" v={`${(100 * o.best).toFixed(1)} %`} />
              </div>
            ))}
            <p className="text-[11px] text-ink-soft">arm means: {means.map((v) => v.toFixed(2)).join(" · ")}</p>
            <div>
              <p className="font-semibold text-ink">ε-greedy&apos;s slope, per round</p>
              <Row k="predicted ε × mean gap" v={(dEps * gapMean).toFixed(4)} />
              <Row k="measured, second half" v={slope.toFixed(4)} tone="text-warning" />
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

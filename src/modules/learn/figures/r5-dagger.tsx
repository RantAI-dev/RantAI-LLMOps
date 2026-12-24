"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { Row } from "@/modules/learn/figures/rl-grid";
import { IM, imitation, type Eval, type Table } from "@/modules/learn/lib/rl";

const PW = 520;
const PH = 118;
const LX = 38;
const LW = PW - LX - 8;
const EXT = IM.half * 1.18;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function Strip({ title, tab, ev, stroke }: { title: string; tab: Table; ev: Eval; stroke: string }) {
  const Y = (v: number) => 16 + PH / 2 - ((clamp(v, -EXT, EXT)) / EXT) * (PH / 2);
  const X = (t: number) => LX + (t / IM.T) * LW;
  return (
    <svg viewBox={`0 0 ${PW} ${PH + 24}`} role="img" aria-label={title} className="w-full">
      <text x={LX} y={11} className="fill-ink text-[10.5px] font-semibold">{title}</text>
      <rect x={LX} y={16} width={LW} height={PH} className="fill-surface-2" opacity={0.55} />
      {tab.seen.map((seen, b) => {
        if (!seen) return null;
        const y0 = -IM.half + (b * 2 * IM.half) / IM.bins;
        const y1 = y0 + (2 * IM.half) / IM.bins;
        return <rect key={b} x={LX} y={Y(y1)} width={LW} height={Y(y0) - Y(y1)} className="fill-success" opacity={0.18} />;
      })}
      {[IM.half, -IM.half].map((e) => (
        <line key={e} x1={LX} x2={LX + LW} y1={Y(e)} y2={Y(e)} className="stroke-danger" strokeDasharray="5 4" strokeWidth={1.2} />
      ))}
      <line x1={LX} x2={LX + LW} y1={Y(0)} y2={Y(0)} className="stroke-border" />
      {ev.runs.slice(0, 14).map((ro, i) => (
        <g key={i}>
          <polyline fill="none" strokeWidth={1.3} opacity={0.7} className={stroke} points={ro.ys.map((v, j) => `${X(j).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} />
          {ro.crashed >= 0 ? (
            <path d={`M${X(ro.crashed) - 4},${Y(ro.ys[ro.ys.length - 1]) - 4}l8,8m0,-8l-8,8`} className="stroke-danger" strokeWidth={2} fill="none" />
          ) : null}
        </g>
      ))}
      <text x={LX - 5} y={Y(IM.half) + 3} textAnchor="end" className="fill-danger text-[9px]">edge</text>
      <text x={LX - 5} y={Y(0) + 3} textAnchor="end" className="fill-ink-soft font-mono text-[9px]">0</text>
      <text x={LX - 5} y={Y(-IM.half) + 3} textAnchor="end" className="fill-danger text-[9px]">edge</text>
    </svg>
  );
}

/** Behaviour cloning drifts; DAgger asks the expert where it went (lesson R5). */
export default function R5Dagger() {
  const [sigmaE, setSigmaE] = useState(0);
  const [demos, setDemos] = useState(1);
  const [rounds, setRounds] = useState(2);
  const [seed, setSeed] = useState(7);
  const res = useMemo(() => imitation({ sigmaE, rounds, seed, demos }), [sigmaE, rounds, seed, demos]);
  const surv = (ev: Pick<Eval, "alive">) => ev.alive.map((v, i) => [i, 100 * v] as [number, number]);
  const exAlive = { alive: Array.from({ length: IM.T + 1 }, (_, i) => res.EX.runs.filter((x) => x.crashed < 0 || x.crashed > i).length / res.EX.runs.length) };
  return (
    <FigureFrame
      id="r5-dagger"
      title="Behaviour cloning drifts; DAgger asks the expert where it went"
      tag="Computed live"
      caption="A car in a steady crosswind. The expert steers against the drift and stays near the centre line. The learner is a lookup table over 40 bands of lateral position: the expert's average action where it has data, and no steering where it has none (the shaded bands are where it has data). Behaviour cloning trains on the expert's own drives; one unlucky gust takes it into a band it has never seen. DAgger lets the learner drive, asks the expert to label what it met, and retrains."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="expert noise" value={sigmaE} min={0} max={0.4} step={0.02} onChange={setSigmaE} labelWidth="w-32" />
          <Slider label="demonstrations" value={demos} min={1} max={8} step={1} digits={0} onChange={setDemos} labelWidth="w-32" />
          <Slider label="DAgger rounds" value={rounds} min={0} max={5} step={1} digits={0} onChange={setRounds} labelWidth="w-32" />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New seed</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
          <div className="space-y-1">
            <Strip title={`behaviour cloning · ${res.nData} expert labels`} tab={res.bc} ev={res.BC} stroke="stroke-warning" />
            <Strip
              title={rounds ? `DAgger after ${rounds} round${rounds === 1 ? "" : "s"} · ${res.nAgg} labels` : "DAgger with 0 rounds is behaviour cloning"}
              tab={res.dag}
              ev={res.DAG}
              stroke="stroke-info"
            />
            <p className="text-right text-[10px] text-ink-soft">time step →</p>
          </div>
          <div className="space-y-3">
            <LinePlot
              frame={{ w: 320, h: 190, l: 40, r: 10, t: 18, b: 34 }}
              x={[0, IM.T]}
              y={[0, 105]}
              xTicks={[0, 20, 40, 60, 80]}
              yTicks={[0, 25, 50, 75, 100]}
              xLabel="time step"
              yLabel="% still on the road"
              label="Share of test drives still on the road at each step: the expert, behaviour cloning and DAgger"
              series={[
                { points: surv(exAlive), className: "stroke-success", dash: "4 3", width: 1.6 },
                { points: surv(res.BC), className: "stroke-warning", width: 2 },
                { points: surv(res.DAG), className: "stroke-info", width: 2 },
              ]}
            />
            <div className="space-y-0.5" data-testid="r5-readout">
              <Row k="crashed, behaviour cloning" v={`${Math.round(100 * res.BC.crash)} %`} strong tone="text-warning" />
              <Row k="crashed, DAgger" v={`${Math.round(100 * res.DAG.crash)} %`} strong tone="text-info" />
              <Row k="crashed, the expert itself" v={`${Math.round(100 * res.EX.crash)} %`} tone="text-success" />
              <p className="text-[10.5px] text-ink-soft">{`of ${res.BC.runs.length} test drives`}</p>
            </div>
          </div>
        </div>
        <p className="text-[11.5px] leading-5 text-ink-soft">Raise the expert noise and behaviour cloning improves without any change to the learner: a noisier expert visits more states, so its data covers more of what the learner will meet.</p>
      </div>
    </FigureFrame>
  );
}

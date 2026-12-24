"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { Row } from "@/modules/learn/figures/rl-grid";
import { PG, moments, pgEstimates, trueGrad } from "@/modules/learn/lib/rl";
import { makeRng } from "@/modules/learn/lib/rng";

const VW = 760;
const VH = 300;
const SX0 = 214;
const SX1 = VW - 16;
const TOP = 34;
const BOTTOM = 262;
const K = PG.mu.length;
const RH = (BOTTOM - TOP) / K;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Two hundred REINFORCE gradient estimates, with and without a baseline (lesson R3). */
export default function R3Pg() {
  const [N, setN] = useState(8);
  const [offset, setOffset] = useState(2);
  const [sigma, setSigma] = useState(0.3);
  const [seed, setSeed] = useState(3);
  const tg = useMemo(() => trueGrad(PG.theta, PG.mu), []);
  const est = useMemo(() => pgEstimates({ theta: PG.theta, mu: PG.mu, sigma, offset, N, reps: 200, seed }), [N, offset, sigma, seed]);
  const mN = useMemo(() => moments(est.none), [est]);
  const mB = useMemo(() => moments(est.base), [est]);
  // the horizontal scale is symmetric and wide enough for 99 % of every estimate
  const D = useMemo(() => {
    const all = est.none.concat(est.base).flat().map(Math.abs).sort((p, q) => p - q);
    return Math.max(0.05, all[Math.floor(all.length * 0.99)] * 1.08, 1.4 * Math.max(...tg.g.map(Math.abs)));
  }, [est, tg]);
  const X = (v: number) => SX0 + ((clamp(v, -D, D) + D) / (2 * D)) * (SX1 - SX0);
  const jitter = useMemo(() => {
    const r = makeRng(99);
    return Array.from({ length: 2 * K * 200 }, () => r.next() - 0.5);
  }, []);
  const pmax = Math.max(...tg.p);
  const ticks = [-D, -D / 2, 0, D / 2, D];
  const ratio = mN.total / Math.max(1e-12, mB.total);
  const lanes = [
    { list: est.none, m: mN, cls: "fill-warning", stroke: "stroke-warning", off: -0.2 },
    { list: est.base, m: mB, cls: "fill-info", stroke: "stroke-info", off: 0.2 },
  ] as const;
  return (
    <FigureFrame
      id="r3-pg"
      title="Two hundred gradient estimates, with and without a baseline"
      tag="Computed live"
      caption="A softmax policy over four actions; action k pays mu_k plus the offset plus noise. Each dot is one REINFORCE estimate from a batch of N. Both clouds are centred on the true gradient, so the baseline adds no bias, but without it the spread grows with the offset, because every sampled action is pushed up by the whole reward."
    >
      <div className="space-y-3">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="batch N" value={N} min={2} max={64} step={1} digits={0} onChange={setN} labelWidth="w-28" />
          <Slider label="reward offset" value={offset} min={0} max={5} step={0.1} digits={1} format={(v) => `+${v.toFixed(1)}`} onChange={setOffset} labelWidth="w-28" />
          <Slider label="reward noise σ" value={sigma} min={0} max={1} step={0.05} onChange={setSigma} labelWidth="w-28" />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New batches</FigButton>
          </div>
        </div>
        <svg viewBox={`0 0 ${VW} ${VH}`} role="img" aria-label="For each of four actions, 200 gradient estimates without a baseline and with one, against the true gradient" className="w-full" data-testid="r3-plot">
          <text x={SX0} y={12} className="fill-ink text-[11px] font-semibold">{`each dot: one batch of ${N} samples → one estimate of ∂J/∂θk`}</text>
          <g className="text-[10px]">
            <circle cx={SX0 + 4} cy={25} r={3} className="fill-warning" />
            <text x={SX0 + 12} y={28} className="fill-ink-soft">no baseline</text>
            <circle cx={SX0 + 94} cy={25} r={3} className="fill-info" />
            <text x={SX0 + 102} y={28} className="fill-ink-soft">leave-one-out baseline</text>
            <line x1={SX0 + 232} x2={SX0 + 246} y1={25} y2={25} strokeWidth={2} className="stroke-primary" />
            <text x={SX0 + 252} y={28} className="fill-ink-soft">true gradient</text>
          </g>
          <text x={36} y={TOP - 6} className="fill-ink text-[11px] font-semibold">policy π</text>
          <text x={138} y={TOP - 6} className="fill-ink text-[11px] font-semibold">reward μ</text>
          {Array.from({ length: K }, (_, k) => {
            const y = TOP + k * RH;
            const cy = y + RH / 2;
            return (
              <g key={k}>
                {k % 2 === 0 ? <rect x={SX0 - 6} y={y + 1} width={SX1 - SX0 + 12} height={RH - 2} className="fill-surface-2" opacity={0.6} /> : null}
                <text x={14} y={cy + 4} className="fill-ink text-[11px] font-bold">{`a${k + 1}`}</text>
                <rect x={36} y={cy - 6} width={Math.max(2, (50 * tg.p[k]) / pmax)} height={12} rx={3} className="fill-purple" />
                <text x={92} y={cy + 3.5} className="fill-ink font-mono text-[10.5px]">{tg.p[k].toFixed(2)}</text>
                <text x={150} y={cy + 3.5} className="fill-ink font-mono text-[10.5px]">{PG.mu[k].toFixed(2)}</text>
                {lanes.map((ln, li) => {
                  const yy = cy + ln.off * RH;
                  return (
                    <g key={li}>
                      {ln.list.map((g, i) => (
                        <circle key={i} cx={X(g[k])} cy={yy + jitter[(k * 2 + li) * 200 + i] * RH * 0.26} r={1.7} className={ln.cls} opacity={0.4} />
                      ))}
                      <line x1={X(ln.m.mean[k])} x2={X(ln.m.mean[k])} y1={yy - RH * 0.16} y2={yy + RH * 0.16} strokeWidth={2} className={ln.stroke} />
                    </g>
                  );
                })}
                <line x1={X(tg.g[k])} x2={X(tg.g[k])} y1={y + 3} y2={y + RH - 3} strokeWidth={1.6} className="stroke-primary" />
              </g>
            );
          })}
          <line x1={SX0} x2={SX1} y1={BOTTOM} y2={BOTTOM} className="stroke-border" />
          <line x1={X(0)} x2={X(0)} y1={TOP} y2={BOTTOM} className="stroke-border" strokeDasharray="3 3" />
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={X(v)} x2={X(v)} y1={BOTTOM} y2={BOTTOM + 4} className="stroke-border" />
              <text x={X(v)} y={BOTTOM + 15} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{v.toFixed(2)}</text>
            </g>
          ))}
          <text x={(SX0 + SX1) / 2} y={BOTTOM + 31} textAnchor="middle" className="fill-ink-soft text-[10px]">estimated gradient component</text>
        </svg>
        <div className="grid gap-x-8 gap-y-0.5 md:grid-cols-3" data-testid="r3-readout">
          <Row k="variance, no baseline" v={mN.total.toFixed(3)} strong tone="text-warning" />
          <Row k="with baseline" v={mB.total.toFixed(3)} strong tone="text-info" />
          <Row k="ratio" v={`${ratio.toFixed(1)}×`} strong />
        </div>
      </div>
    </FigureFrame>
  );
}

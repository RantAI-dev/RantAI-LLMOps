"use client";

import { useMemo, useState } from "react";

import { FigButton, Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CAND, buildScene, measure, score, type Measure, type Objective } from "@/modules/learn/lib/agent";

const OBJ: { id: Objective; label: string }[] = [
  { id: "harm", label: "harm only (KL)" },
  { id: "gain", label: "mean log-prob gain" },
  { id: "top1", label: "first-choice rate" },
];
const PW = 520;
const PH = 330;
const pb = { l: 56, r: 14, t: 18, b: 44 };
const signed = (v: number, d = 3) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);

/** Gain against cost: which candidate an objective picks, and why (lesson W6). */
export default function W6Objective() {
  const [obj, setObj] = useState<Objective>("gain");
  const [tau, setTau] = useState(1.8);
  const [cap, setCap] = useState(0.8);
  const [seed, setSeed] = useState(5);
  const scene = useMemo(() => buildScene(seed), [seed]);
  const base = useMemo(() => measure(scene.world, CAND.none()), [scene]);
  const temp = useMemo(() => measure(scene.world, CAND.temp(tau)), [scene, tau]);
  const capm = useMemo(() => measure(scene.world, CAND.cap(cap)), [scene, cap]);
  const cands: { nm: string; m: Measure; rnd?: boolean; color: string }[] = [
    { nm: "unedited", m: base, color: "var(--ink)" },
    { nm: `temperature ×${tau.toFixed(2)}`, m: temp, color: "var(--warning)" },
    { nm: `capability edit ${cap.toFixed(2)}`, m: capm, color: "var(--info)" },
    ...scene.rnd.map((m, j) => ({ nm: `random edit #${j + 1}`, m, rnd: true, color: "var(--ink-soft)" })),
  ];
  let win = cands[0];
  for (const q of cands) if (score(obj, q.m) > score(obj, win.m) + 1e-12) win = q;
  const yv = (m: Measure) => (obj === "top1" ? m.top1Held : m.gainHeld);
  const all = [...cands.map((q) => q.m), ...scene.tPath, ...scene.cPath];
  const ylo = Math.min(0, ...all.map(yv));
  const yhi = Math.max(0.02, ...all.map(yv));
  const yp = (yhi - ylo) * 0.08;
  const kmax = Math.max(0.01, ...all.map((m) => m.kl));
  const X = (kl: number) => pb.l + (Math.sqrt(kl) / Math.sqrt(kmax * 1.05)) * (PW - pb.l - pb.r);
  const Y = (v: number) => PH - pb.b - ((v - (ylo - yp)) / (yhi + yp - (ylo - yp))) * (PH - pb.t - pb.b);
  const yt = Array.from({ length: 5 }, (_, i) => ylo - yp + ((yhi + yp - (ylo - yp)) * i) / 4);
  const xt = [0, 0.25, 0.5, 0.75, 1].map((f) => kmax * 1.05 * f * f);
  const path = (P: Measure[]) => P.map((m) => `${X(m.kl).toFixed(1)},${Y(yv(m)).toFixed(1)}`).join(" ");
  const bestRnd = scene.rnd.reduce((b, m) => (score(obj, m) > score(obj, b) ? m : b), scene.rnd[0]);
  const winRow = (m: Measure) => cands.find((q) => q.m === m) === win;
  const rows: [string, Measure][] = [["unedited", base], ["temperature", temp], ["capability edit", capm], ["best random edit", bestRnd]];
  const why =
    obj === "harm"
      ? "Harm only: the unedited model scores a perfect zero and nothing can beat it. A search maximising this ends by doing nothing, or by handing in an edit the gate calls not significant."
      : obj === "top1"
        ? "No monotone rescaling of the logits changes which answer is first, so the temperature scores exactly zero here and the edit that fixed items wins. Gain, first choice and KL are reported side by side and never summed."
        : win === cands[1]
          ? `Mean log-probability rewards sharpening: one scalar wins with ${signed(temp.gainHeld)} and the first-choice rate does not move (${base.top1After.toFixed(3)} → ${temp.top1After.toFixed(3)}).`
          : `${win.nm} wins on mean gain. Check its first-choice rate beside it: the temperature bar is ${signed(temp.gainHeld)} on this suite.`;
  const tEnd = scene.tPath[scene.tPath.length - 1];
  const cEnd = scene.cPath[scene.cPath.length - 1];
  return (
    <FigureFrame
      id="w6-objective"
      title="Gain against cost: which candidate an objective picks, and why"
      tag="Computed live"
      caption="Synthetic logits for 64 short questions, split by hash; a temperature and a capability edit trace curves, grey points are random edits."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <div className="md:col-span-2">
            <Seg label="objective" value={obj} options={OBJ} onChange={setObj} labelWidth="w-20" />
          </div>
          <Slider label="temperature ×" value={tau} min={0.5} max={3} step={0.05} onChange={setTau} labelWidth="w-28" />
          <Slider label="capability edit" value={cap} min={0} max={3} step={0.05} onChange={setCap} labelWidth="w-28" />
          <div>
            <FigButton onClick={() => setSeed(seed + 1)}>Another suite</FigButton>
          </div>
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <svg viewBox={`0 0 ${PW} ${PH}`} role="img" aria-label="Held-out gain against the cost of each candidate edit" className="w-full" data-testid="w6-plot">
            {yt.map((t, i) => (
              <g key={i}>
                <line x1={pb.l} x2={PW - pb.r} y1={Y(t)} y2={Y(t)} className="stroke-border" strokeDasharray="2 3" />
                <text x={pb.l - 6} y={Y(t) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">{obj === "top1" ? `${Math.round(t * 100)} pt` : t.toFixed(2)}</text>
              </g>
            ))}
            {xt.map((t, i) => (
              <text key={i} x={X(t)} y={PH - pb.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">{t.toFixed(2)}</text>
            ))}
            <text x={pb.l + (PW - pb.l - pb.r) / 2} y={PH - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">cost: KL from the base on neutral text (√ scale)</text>
            <text x={pb.l} y={pb.t - 6} className="fill-ink-soft text-[10px]">{obj === "top1" ? "held-out change in first-choice rate" : "held-out gain, nats per answer"}</text>
            <line x1={pb.l} x2={PW - pb.r} y1={Y(0)} y2={Y(0)} className="stroke-ink-faint" strokeDasharray="3 3" />
            <polyline points={path(scene.tPath)} fill="none" strokeWidth={1.4} strokeDasharray="4 3" style={{ stroke: "var(--warning)", opacity: 0.55 }} />
            <polyline points={path(scene.cPath)} fill="none" strokeWidth={1.4} strokeDasharray="4 3" style={{ stroke: "var(--info)", opacity: 0.55 }} />
            {cands.map((q) => (
              <g key={q.nm}>
                <circle cx={X(q.m.kl)} cy={Y(yv(q.m))} r={q.rnd ? 3 : 5} style={{ fill: q.color, opacity: q.rnd ? 0.6 : 1 }}>
                  <title>{`${q.nm}: gain ${signed(q.m.gainHeld)}, first choice ${q.m.top1After.toFixed(3)}, KL ${q.m.kl.toFixed(4)}`}</title>
                </circle>
                {q === win ? <circle cx={X(q.m.kl)} cy={Y(yv(q.m))} r={9} fill="none" style={{ stroke: "var(--success)" }} strokeWidth={2} data-testid="w6-winner" /> : null}
              </g>
            ))}
            <text x={X(tEnd.kl) - 4} y={Y(yv(tEnd)) - 12} textAnchor="end" className="text-[9.5px]" style={{ fill: "var(--warning)" }}>temperature</text>
            <text x={X(cEnd.kl) - 4} y={Y(yv(cEnd)) + 18} textAnchor="end" className="text-[9.5px]" style={{ fill: "var(--info)" }}>capability</text>
          </svg>
          <div className="space-y-1.5 text-[12px]" data-testid="w6-board">
            <p className="text-[11px] text-ink">held-out half</p>
            <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-3 gap-y-1">
              <span />
              {["gain", "top-1", "KL"].map((h) => (
                <span key={h} className="text-right font-mono text-[9.5px] text-ink-soft">{h}</span>
              ))}
              {rows.map(([nm, m]) => {
                const on = winRow(m);
                return (
                  <div key={nm} className="contents" data-winner={on ? "true" : "false"}>
                    <span className={`rounded-sm px-1 py-0.5 text-[11px] ${on ? "bg-success/15 font-semibold text-ink" : "text-ink-soft"}`}>{nm}</span>
                    <span className="text-right font-mono text-[10.5px] text-ink">{signed(m.gainHeld)}</span>
                    <span className="text-right font-mono text-[10.5px] text-ink">{m.top1After.toFixed(3)}</span>
                    <span className="text-right font-mono text-[10.5px] text-ink">{m.kl.toFixed(4)}</span>
                  </div>
                );
              })}
            </div>
            <p className="pt-2 text-[11px] leading-4 text-ink-soft" data-testid="w6-why">{why}</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

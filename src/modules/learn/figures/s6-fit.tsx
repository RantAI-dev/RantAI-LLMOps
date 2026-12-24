"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { BUDGETS, PRESETS, SIZES, TRUE_LAW, count, fitLaw, lawLoss, makeRuns, optimum, sup, type Law } from "@/modules/learn/lib/systems";

const TONES = [
  { stroke: "stroke-info", fill: "fill-info", bg: "bg-info", text: "text-info" },
  { stroke: "stroke-success", fill: "fill-success", bg: "bg-success", text: "text-success" },
  { stroke: "stroke-primary", fill: "fill-primary", bg: "bg-primary", text: "text-primary" },
  { stroke: "stroke-warning", fill: "fill-warning", bg: "bg-warning", text: "text-warning" },
  { stroke: "stroke-purple", fill: "fill-purple", bg: "bg-purple", text: "text-purple" },
] as const;
const A = { w: 430, h: 270, l: 44, r: 10, t: 16, b: 40 };
const B = { w: 330, h: 270, l: 50, r: 10, t: 16, b: 40 };
const lg = Math.log10;
const ids = (pred: (bi: number, si: number) => boolean) => BUDGETS.flatMap((_, bi) => SIZES.map((__, si) => [bi, si] as const)).filter(([bi, si]) => pred(bi, si)).map(([bi, si]) => bi * 7 + si);

/** Fit a scaling law to an IsoFLOP grid you choose, then read off the compute-optimal model far beyond it (lesson S6). */
export default function S6Fit() {
  const [noise, setNoise] = useState(0.005);
  const [lgC, setLgC] = useState(23);
  const [seed, setSeed] = useState(1);
  const [sel, setSel] = useState<number[]>(() => ids(PRESETS.all));
  const runs = useMemo(() => makeRuns(seed, noise), [seed, noise]);
  const chosen = useMemo(() => new Set(sel), [sel]);
  const fit = useMemo(() => fitLaw(runs.filter((r) => chosen.has(r.bi * 7 + r.si))), [runs, chosen]);
  const Ct = 10 ** lgC;
  const tru = optimum(TRUE_LAW, Ct);
  const losses = runs.map((r) => r.loss);
  const ymin = Math.min(...losses) - 0.05;
  const ymax = Math.min(Math.max(...losses) + 0.05, ymin + 3.5);
  const ax = (N: number) => A.l + ((lg(N) - lg(8e6)) / (lg(1.25e9) - lg(8e6))) * (A.w - A.l - A.r);
  const ay = (v: number) => A.h - A.b - ((Math.min(ymax, Math.max(ymin, v)) - ymin) / (ymax - ymin)) * (A.h - A.t - A.b);
  const curve = (p: Law, C: number) => Array.from({ length: 61 }, (_, k) => { const N = 10 ** (6.9 + (2.2 * k) / 60); return `${ax(N).toFixed(1)},${ay(lawLoss(p, N, C / (6 * N))).toFixed(1)}`; }).join(" ");
  const qpts = Array.from({ length: 51 }, (_, k) => { const C = 10 ** (17 + (8 * k) / 50); return { C, t: optimum(TRUE_LAW, C).N, f: fit ? optimum(fit, C).N : Number.NaN }; });
  const all = qpts.flatMap((q) => [q.t, q.f]).filter((v) => Number.isFinite(v) && v > 0);
  const nlo = Math.max(1e6, Math.min(...all) / 1.5);
  const nhi = Math.min(1e15, Math.max(...all) * 1.5);
  const bx = (C: number) => B.l + ((lg(C) - 17) / 8) * (B.w - B.l - B.r);
  const by = (N: number) => B.h - B.b - ((lg(N) - lg(nlo)) / (lg(nhi) - lg(nlo))) * (B.h - B.t - B.b);
  const line = (key: "t" | "f") => qpts.filter((q) => Number.isFinite(q[key])).map((q) => `${bx(q.C).toFixed(1)},${by(q[key]).toFixed(1)}`).join(" ");
  const fo = fit ? optimum(fit, Ct) : null;
  const errN = fo ? fo.N / tru.N - 1 : 0;
  const sgn = (v: number) => `${v >= 0 ? "+" : ""}${(100 * v).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`;
  const toggle = (id: number) => setSel((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const lgLabel = `10${sup(lgC.toFixed(1).replace(/\.0$/, ""))}`;
  const rows: [string, string, string][] = fit && fo
    ? [
        ["fitted α, β", `${fit.a.toFixed(3)}, ${fit.b.toFixed(3)}`, "0.340, 0.280"],
        ["fitted E", fit.E.toFixed(2), "1.69"],
        ["N* (parameters)", count(fo.N), count(tru.N)],
        ["D* (tokens)", count(fo.D), count(tru.D)],
        ["error in N*", sgn(errN), ""],
        ["loss at true N*", lawLoss(fit, tru.N, tru.D).toFixed(3), tru.L.toFixed(3)],
      ]
    : [];
  return (
    <FigureFrame
      id="s6-fit"
      title="Fit a scaling law, then trust it"
      tag="Computed live"
      caption="Thirty-five runs on an IsoFLOP grid: five compute budgets, seven model sizes each, losses drawn from a known law plus noise. Click cells in the grid to choose which runs you can afford, fit the five-constant law to them, and read off the compute-optimal model for a budget far beyond any run. The truth is known here, so the error is too."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="noise" value={noise} min={0} max={0.03} step={0.0025} format={(v) => `±${(100 * v).toFixed(1)}%`} onChange={setNoise} labelWidth="w-28" />
          <Slider label="target budget" value={lgC} min={20} max={25} step={0.1} format={(v) => `10${sup(v.toFixed(1).replace(/\.0$/, ""))} FLOPs`} onChange={setLgC} labelWidth="w-28" />
          <div className="flex flex-wrap items-center gap-1.5 md:col-span-2">
            <FigButton onClick={() => setSel(ids(PRESETS.all))}>All 35 runs</FigButton>
            <FigButton onClick={() => setSel(ids(PRESETS.small))}>Two smallest budgets</FigButton>
            <FigButton onClick={() => setSel(ids(PRESETS.big))}>Two largest budgets</FigButton>
            <FigButton onClick={() => setSeed((v) => v + 1)}>New noise</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">IsoFLOP curves: loss against model size, one per budget</p>
            <svg viewBox={`0 0 ${A.w} ${A.h}`} role="img" aria-label="Loss against model size for five compute budgets: the runs, the true curves and the fitted curves" className="w-full" data-testid="s6-isoflop">
              {[1e7, 1e8, 1e9].map((N) => (
                <g key={N}>
                  <line x1={ax(N)} x2={ax(N)} y1={A.t} y2={A.h - A.b} className="stroke-border" opacity={0.6} />
                  <text x={ax(N)} y={A.h - A.b + 13} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{count(N)}</text>
                </g>
              ))}
              {[0, 1, 2, 3].map((n) => {
                const v = Math.ceil(ymin) + n;
                return v < ymax ? (
                  <g key={n}>
                    <line x1={A.l} x2={A.w - A.r} y1={ay(v)} y2={ay(v)} className="stroke-border" opacity={0.6} />
                    <text x={A.l - 5} y={ay(v) + 3.5} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{v.toFixed(1)}</text>
                  </g>
                ) : null;
              })}
              <rect x={A.l} y={A.t} width={A.w - A.l - A.r} height={A.h - A.t - A.b} fill="none" className="stroke-ink-faint" />
              <text x={(A.l + A.w - A.r) / 2} y={A.h - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">parameters N</text>
              <text x={A.l} y={A.t - 4} className="fill-ink-soft text-[10px]">loss</text>
              <svg x={A.l} y={A.t} width={A.w - A.l - A.r} height={A.h - A.t - A.b} viewBox={`${A.l} ${A.t} ${A.w - A.l - A.r} ${A.h - A.t - A.b}`}>
                {BUDGETS.map((Cb, bi) => (
                  <g key={bi}>
                    <polyline points={curve(TRUE_LAW, Cb)} fill="none" strokeWidth={1} opacity={0.35} className={TONES[bi].stroke} />
                    {fit ? <polyline points={curve(fit, Cb)} fill="none" strokeWidth={1.6} strokeDasharray="5 3" className={TONES[bi].stroke} /> : null}
                    {runs.filter((r) => r.bi === bi).map((r) => {
                      const on = chosen.has(r.bi * 7 + r.si);
                      return on ? <circle key={r.si} cx={ax(r.N)} cy={ay(r.loss)} r={3.6} className={TONES[bi].fill} /> : <circle key={r.si} cx={ax(r.N)} cy={ay(r.loss)} r={3} fill="none" opacity={0.45} className={TONES[bi].stroke} />;
                    })}
                    {fit
                      ? (() => {
                          const o = optimum(fit, Cb);
                          return o.N > 8e6 && o.N < 1.25e9 ? <rect x={ax(o.N) - 3.5} y={ay(o.L) - 3.5} width={7} height={7} transform={`rotate(45 ${ax(o.N)} ${ay(o.L)})`} className={TONES[bi].fill} /> : null;
                        })()
                      : null}
                  </g>
                ))}
              </svg>
            </svg>
            <p className="text-[10.5px] text-ink-soft">◆ the fit&apos;s optimum for each budget · colours as in the grid below · dashed = your fit, thin = the truth</p>
          </div>
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-ink">compute-optimal N*, extrapolated</p>
            <svg viewBox={`0 0 ${B.w} ${B.h}`} role="img" aria-label="The compute-optimal model size against compute, for the true law and for your fit, far beyond the runs" className="w-full">
              <rect x={bx(1e17)} y={B.t} width={bx(1e19) - bx(1e17)} height={B.h - B.t - B.b} className="fill-surface-2" />
              <text x={(bx(1e17) + bx(1e19)) / 2} y={B.t + 12} textAnchor="middle" className="fill-ink-soft text-[9.5px]">your runs</text>
              {[1e18, 1e20, 1e22, 1e24].map((C) => (
                <text key={C} x={bx(C)} y={B.h - B.b + 13} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{`10${sup(Math.round(lg(C)))}`}</text>
              ))}
              {[1e8, 1e9, 1e10, 1e11, 1e12].filter((N) => N > nlo && N < nhi).map((N) => (
                <g key={N}>
                  <line x1={B.l} x2={B.w - B.r} y1={by(N)} y2={by(N)} className="stroke-border" opacity={0.6} />
                  <text x={B.l - 5} y={by(N) + 3.5} textAnchor="end" className="fill-ink-soft font-mono text-[9.5px]">{count(N)}</text>
                </g>
              ))}
              <rect x={B.l} y={B.t} width={B.w - B.l - B.r} height={B.h - B.t - B.b} fill="none" className="stroke-ink-faint" />
              <polyline points={line("t")} fill="none" strokeWidth={2} className="stroke-ink-soft" />
              {fit ? <polyline points={line("f")} fill="none" strokeWidth={2} strokeDasharray="5 3" className="stroke-primary" /> : null}
              <line x1={bx(Ct)} x2={bx(Ct)} y1={B.t} y2={B.h - B.b} strokeDasharray="2 3" className="stroke-ink" />
              <text x={(B.l + B.w - B.r) / 2} y={B.h - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">compute C (FLOPs)</text>
            </svg>
            <p className="flex gap-4 text-[10.5px] text-ink-soft">
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-ink-soft align-middle" />true law</span>
              <span><span className="mr-1 inline-block w-4 border-t-2 border-dashed border-primary align-middle" />your fit</span>
            </p>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div>
            <p className="mb-1.5 text-[12.5px] font-semibold text-ink">{`runs you trained (${chosen.size} of 35) — click to toggle`}</p>
            <div className="grid grid-cols-[auto_repeat(7,minmax(0,1fr))] items-center gap-1" data-testid="s6-grid">
              {BUDGETS.map((Cb, bi) => (
                <div key={bi} className="contents">
                  <span className={`pr-1 text-right font-mono text-[10px] ${TONES[bi].text}`}>{`${(Cb / 10 ** Math.floor(lg(Cb))).toFixed(0)}×10${sup(Math.floor(lg(Cb)))}`}</span>
                  {SIZES.map((N, si) => {
                    const id = bi * 7 + si;
                    const on = chosen.has(id);
                    return (
                      <button key={si} type="button" aria-pressed={on} aria-label={`budget ${bi + 1}, ${count(N)} parameters, ${on ? "used" : "not used"}`} onClick={() => toggle(id)} className={`h-5 rounded-[3px] border border-transparent focus-visible:outline-2 focus-visible:outline-ring ${on ? `${TONES[bi].bg} opacity-85` : "bg-surface-2 hover:border-border"}`} />
                    );
                  })}
                </div>
              ))}
              <span />
              {SIZES.map((N, si) => (
                <span key={si} className="text-center font-mono text-[9px] text-ink-soft">{count(N)}</span>
              ))}
            </div>
          </div>
          <div data-testid="s6-verdict">
            <p className="mb-1 text-[12.5px] font-semibold text-ink">{`at ${lgLabel} FLOPs`}</p>
            {fit && fo ? (
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-right text-[10px] text-ink-soft">
                    <th />
                    <th className="font-normal">fit</th>
                    <th className="font-normal">truth</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {rows.map(([k, v1, v2], i) => (
                    <tr key={k} className="text-right">
                      <td className="text-left font-sans text-ink-soft">{k}</td>
                      <td className={i === 4 ? (Math.abs(errN) < 0.1 ? "text-success" : "text-danger") : "text-ink"}>{v1}</td>
                      <td className="text-ink-soft">{v2}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-[11.5px] text-danger">Pick at least five runs, spread over more than one budget and size, to fit five constants.</p>
            )}
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useDeferredValue, useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { TAIL_2, falsePositives, gateDraw, gateReps, verdictOf, type Verdict } from "@/modules/learn/lib/gate";

const pct = (v: number) => `${(100 * v).toFixed(v < 0.1 && v > 0 ? 1 : 0)} %`;
const signed = (v: number, d: number) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
const RUNGS: { id: Verdict; cond: string; color: string }[] = [
  { id: "regressed", cond: "z ≤ −2", color: "var(--danger)" },
  { id: "not_significant", cond: "−2 < z < 2", color: "var(--warning)" },
  { id: "confirmed", cond: "z ≥ 2 *", color: "var(--success)" },
];
const PW = 560;
const PH = 250;
const pb = { l: 54, r: 10, t: 12, b: 30 };

/** The gate on simulated items: paired differences, z, the verdict, and how often nothing passes (lesson W5). */
export default function W5Gate() {
  const [mu, setMu] = useState(0.04);
  const [sigma, setSigma] = useState(0.2);
  const [n, setN] = useState(120);
  const [kk, setKk] = useState(10);
  const [seed, setSeed] = useState(1);
  const dn = useDeferredValue(n);
  const dk = useDeferredValue(kk);
  const dsig = useDeferredValue(sigma);
  const g = useMemo(() => gateDraw(mu, sigma, n, seed), [mu, sigma, n, seed]);
  const fp = useMemo(() => falsePositives(dn, dk, dsig, gateReps(dn, dk)), [dn, dk, dsig]);
  const S = g.stats;
  const v = verdictOf(S.z);
  const d = useMemo(() => [...g.held].sort((a, b) => a - b), [g.held]);
  const ci: [number, number] = [S.mean - 1.96 * S.se, S.mean + 1.96 * S.se];
  const lo = Math.min(-0.05, ...d);
  const hi = Math.max(0.05, ...d);
  const pad = (hi - lo) * 0.06;
  const X = (i: number) => pb.l + 6 + (i / Math.max(1, d.length - 1)) * (PW - pb.l - pb.r - 12);
  const Y = (y: number) => PH - pb.b - ((y - (lo - pad)) / (hi + pad - (lo - pad))) * (PH - pb.t - pb.b);
  const vcol = RUNGS.find((r) => r.id === v)!.color;
  const bars: [string, number, string][] = [
    ["one null, judged on held-out items", fp.one, "var(--info)"],
    [`best of ${dk}, judged where it was chosen`, fp.sel, "var(--danger)"],
    [`best of ${dk}, then judged on held-out`, fp.held, "var(--success)"],
  ];
  const bmax = Math.max(0.25, ...bars.map((b) => b[1]));
  const rows: [string, string][] = [
    ["items: selection / held-out (by hash)", `${g.sel.length} / ${g.held.length}`],
    ["mean difference", signed(S.mean, 4)],
    ["SE = sd / √n", S.se.toFixed(4)],
    ["z = mean / SE", S.z.toFixed(2)],
    ["improved / worse", `${S.up} / ${S.down}`],
    ["95 % interval", `${ci[0].toFixed(3)} … ${ci[1].toFixed(3)}`],
  ];
  const yt = Array.from({ length: 5 }, (_, i) => lo - pad + ((hi + pad - (lo - pad)) * i) / 4);
  return (
    <FigureFrame
      id="w5-gate"
      title="The gate on simulated items: paired differences, z, the verdict — and how often nothing passes"
      tag="Computed live"
      caption="Each item's score is the edited model's log-probability of the right answer less the original's, judged on a held-out half."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="true effect" value={mu} min={-0.1} max={0.3} step={0.005} onChange={setMu} labelWidth="w-28" format={(x) => `${signed(x, 3)} nats`} />
          <Slider label="per-item noise" value={sigma} min={0.05} max={0.6} step={0.01} onChange={setSigma} labelWidth="w-28" />
          <Slider label="items" value={n} min={16} max={304} step={8} digits={0} onChange={setN} labelWidth="w-28" />
          <Slider label="candidates tried" value={kk} min={1} max={40} step={1} digits={0} onChange={setKk} labelWidth="w-28" />
          <div>
            <FigButton onClick={() => setSeed(seed + 1)}>Another draw</FigButton>
          </div>
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div>
            <svg viewBox={`0 0 ${PW} ${PH}`} role="img" aria-label="The held-out differences, sorted, with their mean and interval" className="w-full" data-testid="w5-plot">
              {yt.map((t, i) => (
                <g key={i}>
                  <line x1={pb.l} x2={PW - pb.r} y1={Y(t)} y2={Y(t)} className="stroke-border" strokeDasharray="2 3" />
                  <text x={pb.l - 6} y={Y(t) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">{t.toFixed(2)}</text>
                </g>
              ))}
              <rect x={pb.l + 1} y={Y(ci[1])} width={PW - pb.l - pb.r - 2} height={Math.max(1, Y(ci[0]) - Y(ci[1]))} style={{ fill: vcol, opacity: 0.2 }} />
              <line x1={pb.l} x2={PW - pb.r} y1={Y(0)} y2={Y(0)} className="stroke-ink-soft" strokeDasharray="3 3" />
              {d.map((x, i) => (
                <circle key={i} cx={X(i)} cy={Y(x)} r={d.length > 120 ? 2 : 2.8} style={{ fill: x >= 0 ? "var(--info)" : "var(--purple)" }} />
              ))}
              <line x1={pb.l} x2={PW - pb.r} y1={Y(S.mean)} y2={Y(S.mean)} className="stroke-ink" strokeWidth={1.6} />
              <text x={PW - pb.r - 4} y={Y(S.mean) - 7} textAnchor="end" className="fill-ink text-[9.5px]">mean</text>
              <text x={pb.l} y={pb.t - 2} className="fill-ink-soft text-[10px]">edited − original, nats</text>
              <text x={pb.l + (PW - pb.l - pb.r) / 2} y={PH - 6} textAnchor="middle" className="fill-ink-soft text-[10px]">{`the ${d.length} held-out items, sorted`}</text>
            </svg>
            <div className="mt-2 space-y-1 text-[12px]" data-testid="w5-readout">
              {rows.map(([a, b]) => (
                <div key={a} className="flex max-w-[380px] justify-between gap-3">
                  <span className="text-ink-soft">{a}</span>
                  <span className="font-mono text-ink">{b}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-[11px] text-ink">the verdict, on the held-out half</p>
              <div className="grid grid-cols-3 gap-1.5" data-testid="w5-ladder">
                {RUNGS.map((r) => {
                  const on = r.id === v;
                  return (
                    <div
                      key={r.id}
                      className="rounded-md px-1 py-1.5 text-center"
                      data-on={on ? "true" : "false"}
                      style={{ background: on ? `color-mix(in oklab, ${r.color} 26%, var(--card))` : "var(--surface-2)", outline: on ? `1.5px solid ${r.color}` : "none" }}
                    >
                      <p className={`font-mono text-[10px] ${on ? "font-semibold text-ink" : "text-ink-soft"}`}>{r.id}</p>
                      <p className={`font-mono text-[9.5px] ${on ? "text-ink" : "text-ink-soft"}`}>{r.cond}</p>
                    </div>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[9.5px] leading-4 text-ink-soft">* and beating a random edit of the same size at z ≥ 2, with no regression on the facts suite or perplexity — two rungs this figure does not simulate.</p>
            </div>
            <div data-testid="w5-fp">
              <p className="mb-1.5 text-[11px] text-ink">{`when the edit does nothing (${fp.reps.toLocaleString("en-GB")} suites, ${dn} items each)`}</p>
              {bars.map(([a, b, c]) => (
                <div key={a} className="mb-1.5">
                  <p className="text-[10px] text-ink-soft">{a}</p>
                  <div className="flex items-center gap-2">
                    <div className="relative h-2.5 flex-1 rounded-sm bg-surface-2">
                      <div className="h-full rounded-sm" style={{ width: `${(100 * b) / bmax}%`, background: c }} />
                      <div className="absolute -top-0.5 h-3.5 w-px border-l border-dashed border-ink" style={{ left: `${(100 * TAIL_2) / bmax}%` }} />
                    </div>
                    <span className="w-10 shrink-0 font-mono text-[10px] text-ink">{pct(b)}</span>
                  </div>
                </div>
              ))}
              <p className="text-[9.5px] leading-4 text-ink-soft">{`Dotted: 2.3 %, the normal tail above z = 2. Best of ${dk} independent tries, in theory: ${pct(fp.theory)}.`}</p>
            </div>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

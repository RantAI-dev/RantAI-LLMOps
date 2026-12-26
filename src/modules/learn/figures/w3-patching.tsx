"use client";

import { useMemo, useState } from "react";

import { FigButton, Seg } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { PATCH_SITES, traceLedger } from "@/modules/learn/lib/patching";

type Metric = "ld" | "prob";
const cellColor = (v: number) => `color-mix(in oklab, ${v >= 0 ? "var(--info)" : "var(--danger)"} ${Math.round(Math.min(1, Math.abs(v)) * 80)}%, var(--card))`;

/** Activation patching on a ledger: where the answer lives, layer by position (lesson W3). */
export default function W3Patching() {
  const [metric, setMetric] = useState<Metric>("ld");
  const [seed, setSeed] = useState(10);
  const res = useMemo(() => traceLedger(PARAMS, seed), [seed]);
  const G = res.grid[metric];
  const lead =
    metric === "ld"
      ? `clean: “${res.answer}” leads “${res.other}” by ${res.ld[0].toFixed(1)} · corrupted: ${res.ld[1].toFixed(1)} · cell = share of that gap recovered`
      : `clean: p(“${res.answer}”) = ${res.p[0].toFixed(2)} · corrupted: ${res.p[1].toFixed(3)} · cell = share of that gap recovered`;
  const vmax = Math.max(1, ...res.dla.map((d) => Math.abs(d[1])));
  const sum = res.dla.reduce((s, d) => s + d[1], 0);
  return (
    <FigureFrame
      id="w3-patching"
      title="Activation patching on a ledger: where the answer lives, layer by position"
      tag="Computed live"
      caption="The clean ledger and a corrupted one differ in one item; each cell patches one activation of the corrupted run from the clean run."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Seg
            label="metric"
            value={metric}
            options={[
              { id: "ld", label: "logit difference" },
              { id: "prob", label: "probability" },
            ]}
            onChange={setMetric}
          />
          <FigButton onClick={() => setSeed(seed + 1)}>Another ledger</FigButton>
        </div>
        <p className="text-[12px] text-ink" data-testid="w3-lead">{lead}</p>
        {!res.ok ? <p className="text-[12px] text-danger">This ledger is one the micro-model gets wrong; press Another ledger.</p> : null}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-px text-center" data-testid="w3-grid">
              <thead>
                <tr>
                  <th />
                  {res.words.map((w, k) => {
                    const changed = res.corruptWords[k] !== w;
                    return (
                      <th key={k} className={`px-0.5 pb-1 font-mono text-[10px] font-normal ${changed ? "text-danger" : k === res.T - 1 ? "text-warning" : "text-ink-soft"}`}>
                        {changed ? `${w}→${res.corruptWords[k]}` : w}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {PATCH_SITES.map((s, r) => (
                  <tr key={s.name}>
                    <th className="whitespace-nowrap pr-2 text-right text-[11px] font-normal text-ink">{s.name}</th>
                    {G[r].map((v, k) => (
                      <td
                        key={k}
                        className="h-[26px] font-mono text-[10px] text-ink"
                        style={{ background: cellColor(v) }}
                        title={`${s.name} at “${res.words[k]}” (position ${k}): copied from the clean run, ${(100 * v).toFixed(0)} % of the answer recovered`}
                        data-cell={`${r}-${k}`}
                        data-v={v.toFixed(3)}
                      >
                        {Math.abs(v) >= 0.05 ? v.toFixed(1) : ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[10px] text-ink-soft">
              <span>depth ↓ · position →</span>
              <span className="flex items-center gap-1">
                −1
                <span className="inline-block h-2 w-24 rounded-sm" style={{ background: `linear-gradient(to right, ${cellColor(-1)}, var(--card), ${cellColor(1)})` }} />
                +1 = all of it back
              </span>
            </p>
          </div>
          <div className="space-y-1.5 text-[12px]" data-testid="w3-dla">
            <p className="text-[11px] text-ink">direct attribution, clean run, last position (nats of LD)</p>
            {res.dla.map(([nm, v]) => {
              const len = (50 * Math.abs(v)) / vmax;
              return (
                <div key={nm} className="flex items-center gap-2">
                  <span className="w-[68px] shrink-0 text-right text-[11px] text-ink">{nm}</span>
                  <div className="relative h-4 flex-1">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
                    <div className="absolute top-[3px] h-[10px]" style={{ background: v >= 0 ? "var(--info)" : "var(--purple)", left: v >= 0 ? "50%" : `${50 - len}%`, width: `${len}%` }} />
                  </div>
                  <span className="w-10 shrink-0 font-mono text-[10px] text-ink-soft">{v.toFixed(1)}</span>
                </div>
              );
            })}
            <div className="flex justify-between gap-3 pt-1">
              <span className="text-ink-soft">sum (= clean LD)</span>
              <span className="font-mono font-semibold text-ink">{sum.toFixed(2)}</span>
            </div>
            <p className="pt-1 text-[10.5px] leading-4 text-ink-soft">Nothing at the bound item&apos;s position appears here: attribution sees only what reached the answer directly, not where it came from.</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

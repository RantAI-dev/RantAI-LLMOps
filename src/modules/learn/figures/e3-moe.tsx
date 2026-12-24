"use client";

import { useMemo, useRef, useState } from "react";

import { Check, Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { MOE, loadSpread, simulateMoe } from "@/modules/learn/lib/moe";

const DURATION = 14;
const W = 760;
const X0 = 70;
const ROW = 20;
const TOP = 24;

/** A router sends each token to a few of eight experts; a budget keeps only some of them in memory (lesson E3). */
export default function E3Moe() {
  const [topk, setTopk] = useState(2);
  const [budget, setBudget] = useState(3);
  const [balance, setBalance] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const steps = useMemo(() => simulateMoe(topk, budget, balance), [topk, budget, balance]);
  const NT = MOE.tokens;
  const NE = MOE.experts;
  // the last sixth of the loop holds the finished strip before it starts over
  const upto = Math.max(1, Math.min(NT, Math.floor(Math.min(1, tl.t / DURATION / 0.84) * NT)));
  const sn = steps[upto - 1];
  const pitch = (W - X0 - 10) / NT;
  const used = sn.load.filter((v) => v > 0).length;
  const spread = loadSpread(sn.load);
  const balanceText = used < NE ? `${used} of ${NE} experts have had work so far` : `${balance ? "balanced" : "unbalanced"}: the busiest expert did ${fmt(spread, 1)}× the quietest`;
  const maxLoad = Math.max(...sn.load, 1e-9);
  const barW = (W - X0 - 10) / NE;
  const hitRate = Math.round((100 * sn.hits) / (sn.hits + sn.loads || 1));
  return (
    <FigureFrame
      id="e3-moe"
      title="A router, eight experts and a budget"
      tag="Computed live"
      caption="In a mixture-of-experts layer the feed-forward network is replaced by many, and a small **router** picks a couple per token. The arithmetic per token stays small; the *memory* does not, because any expert may be needed next. The bottom strip shows one answer: keep a budget's worth resident and stream the rest from disk."
    >
      <div ref={root} className="space-y-3">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="experts per token" value={topk} min={1} max={4} step={1} digits={0} onChange={setTopk} labelWidth="w-32" />
          <Slider label="resident experts" value={budget} min={1} max={8} step={1} digits={0} onChange={setBudget} labelWidth="w-32" />
        </div>
        <Check label="load balancing" checked={balance} onChange={setBalance} />
        <svg viewBox={`0 0 ${W} ${TOP + NE * ROW + 76}`} role="img" aria-label="Which experts each token was sent to, and how much work each expert got" className="w-full">
          <text x={0} y={12} className="fill-ink-soft text-[10px]">
            tokens
          </text>
          {Array.from({ length: upto }, (_, i) => (
            <rect key={i} x={X0 + i * pitch} y={2} width={Math.max(2, pitch - 3)} height={12} rx={3} className="fill-surface-2" />
          ))}
          {Array.from({ length: NE }, (_, e) => (
            <g key={e}>
              <text x={X0 - 8} y={TOP + e * ROW + ROW / 2 + 2} textAnchor="end" className="fill-ink-soft text-[10px]">
                expert {e + 1}
              </text>
              <rect x={X0 - 0.5} y={TOP + e * ROW + 0.5} width={W - X0 - 10} height={ROW - 3} className="fill-none stroke-border" />
            </g>
          ))}
          {steps.slice(0, upto).map((st, i) =>
            st.chosen.map((c) => (
              <rect key={`${i}-${c.expert}`} x={X0 + i * pitch} y={TOP + c.expert * ROW + 2} width={Math.max(2, pitch - 3)} height={ROW - 7} rx={2} className="fill-info" fillOpacity={0.25 + 0.75 * c.w} />
            )),
          )}
          <text x={0} y={TOP + NE * ROW + 18} className="fill-ink text-[11px] font-semibold">
            how much work each expert got
          </text>
          {sn.load.map((v, e) => {
            const h = (v / maxLoad) * 26;
            const hot = v / maxLoad > 0.9 && !balance && upto === NT;
            return (
              <g key={e}>
                <rect x={X0 + e * barW} y={TOP + NE * ROW + 54 - h} width={barW - 6} height={h} rx={2} className={hot ? "fill-danger" : "fill-info"} />
                <text x={X0 + e * barW + (barW - 6) / 2} y={TOP + NE * ROW + 66} textAnchor="middle" className="fill-ink-soft text-[9px]">
                  {e + 1}
                </text>
              </g>
            );
          })}
        </svg>
        <p className={`text-[12px] ${used < NE ? "text-ink-soft" : balance ? "text-success" : "text-danger dark:text-danger-solid"}`} data-testid="moe-balance">
          {balanceText}
        </p>
        <p className="text-[12px] text-ink" aria-live="polite" data-testid="moe-cache">
          {`${budget} of ${NE} experts resident · ${sn.hits} hits, ${sn.loads} loads from disk, ${sn.evictions} evictions — ${hitRate}\u00a0% of calls served from memory`}
        </p>
        <p className="text-[11px] leading-5 text-ink-soft">The router&apos;s scores here are a slow seeded wave plus a little noise, not a trained router&apos;s; the top-k choice, the load penalty and the cache of resident experts (least recently used out first) are computed from them.</p>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

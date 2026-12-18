"use client";

import { useMemo, useRef, useState } from "react";

import { Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { kl, reward, runRule } from "@/modules/learn/lib/alignment";

const STEPS = 30;
const K = 4;
const DURATION = 10;
const NAMES = ["A: what the reward likes", "B: a near miss", "C: wrong"];
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const rwOf = (r: number) => Math.max(0, Math.min(1, (r + 0.5) / 2.2));

/** A policy over three answers, a reward model that prefers the first, and PPO with a KL leash (lesson D5). */
export default function D5Ppo() {
  const [beta, setBeta] = useState(0.02);
  const [clip, setClip] = useState(0.2);
  const [hack, setHack] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const run = useMemo(() => runRule("ppo", STEPS, { lr: 0.8, clip, beta, hack }, K), [clip, beta, hack]);
  const upto = Math.max(1, Math.floor(ease(Math.max(0, Math.min(1, tl.t / (DURATION * 0.84)))) * STEPS));
  const cur = run.path[upto];
  const R = reward(hack);
  const clipped = run.steps.slice(0, upto).reduce((s, x) => s + (x.clipped ?? 0), 0);
  const pa: [number, number][] = run.path.slice(0, upto + 1).map((p, i) => [i, p[0]]);
  const kls: [number, number][] = run.path.slice(0, upto + 1).map((p, i) => [i, kl(p, [1 / 3, 1 / 3, 1 / 3])]);
  const message = hack > 0.5 ? "with B's score inflated, the policy chases the reward model's mistake: that is reward hacking" : beta > 0.15 ? "a heavy leash keeps the policy near where it started, whatever the reward says" : null;
  return (
    <FigureFrame
      id="d5-ppo"
      title="A reward model, and the leash"
      tag="Computed live"
      caption="The policy starts even between three answers. A reward model prefers the first. Policy gradient pushes towards it, and the KL penalty pulls back towards the model you started with. The update is PPO's: the policy that collected the data is held for four steps, and the readout counts how often the clip switched a term off."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="KL weight β" value={beta} min={0} max={0.4} step={0.01} onChange={setBeta} labelWidth="w-24" />
          <Slider label="PPO clip ε" value={clip} min={0.05} max={0.6} step={0.01} onChange={setClip} labelWidth="w-20" />
          <label className="flex items-center gap-2 text-[13px]">
            <span className="w-28 shrink-0 text-ink-soft">a flawed reward</span>
            <input type="range" min={0} max={1.2} step={0.05} value={hack} onChange={(e) => setHack(Number(e.target.value))} className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary" />
            <output className="w-24 shrink-0 text-right font-mono text-[12px] text-ink tabular-nums">{hack ? `+${fmt(hack)} on B` : "none"}</output>
          </label>
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <table className="w-full text-[12px]" data-testid="ppo-answers">
            <thead>
              <tr className="text-left text-ink-soft">
                <th className="pb-1 font-semibold">answer</th>
                <th className="pb-1 pr-2 font-semibold">reward model&apos;s score</th>
                <th className="pb-1 font-semibold">the policy now</th>
              </tr>
            </thead>
            <tbody>
              {NAMES.map((nm, i) => (
                <tr key={nm}>
                  <td className={`py-1.5 pr-2 ${i === 0 ? "text-ink" : "text-ink-soft"}`}>{nm}</td>
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1.5">
                      <span className={`inline-block h-3 rounded-sm ${R[i] > 0 ? "bg-success" : "bg-danger"}`} style={{ width: `${Math.max(2, rwOf(R[i]) * 70)}px` }} />
                      <span className="font-mono text-[11px] text-ink-soft">{fmt(R[i])}</span>
                    </span>
                  </td>
                  <td className="py-1.5">
                    <span className="flex items-center gap-1.5">
                      <span className={`inline-block h-3 rounded-sm ${i === 0 ? "bg-info" : "bg-purple"}`} style={{ width: `${Math.max(2, cur[i] * 90)}px` }} />
                      <span className="font-mono text-[11px] whitespace-nowrap text-ink" data-testid={`ppo-p${i}`}>
                        {fmt(100 * cur[i], 1)} %
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <LinePlot
              frame={{ w: 400, h: 190, l: 34, r: 10, t: 12, b: 28 }}
              x={[0, STEPS]}
              y={[0, 1.1]}
              xTicks={[0, 10, 20, 30]}
              yTicks={[0, 0.5, 1]}
              xLabel="steps"
              label="Probability of answer A and KL from the start against step"
              series={[
                { points: pa, className: "stroke-info" },
                { points: kls, className: "stroke-purple", dash: "4 3", width: 1.6 },
              ]}
            />
            <p className="flex gap-4 text-[11px] text-ink-soft">
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-info align-middle" />P(A)
              </span>
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-purple align-middle" />
                KL from the start
              </span>
            </p>
          </div>
        </div>
        <p className="text-[12px] leading-5 text-ink" data-testid="ppo-clip">
          step {upto} of {STEPS}: clip bound on {clipped} of {3 * upto} action-terms; the old policy is refreshed every {K} steps
        </p>
        {message ? <p className={`text-[12px] leading-5 ${hack > 0.5 ? "text-danger" : "text-ink-soft"}`}>{message}</p> : null}
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Steps" />
      </div>
    </FigureFrame>
  );
}

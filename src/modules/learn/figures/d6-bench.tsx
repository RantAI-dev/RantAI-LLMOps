"use client";

import { useMemo, useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { runRule, type Probs, type RuleId } from "@/modules/learn/lib/alignment";

const STEPS = 24;
const K_PPO = 4;
const METHODS: { id: RuleId; name: string; stroke: string; fill: string; note: string }[] = [
  { id: "pg", name: "policy gradient", stroke: "stroke-ink-faint", fill: "fill-ink-faint", note: "the plain rule: push up what scored above average. Nothing stops a large step." },
  { id: "ppo", name: "PPO", stroke: "stroke-info", fill: "fill-info", note: "the same push, but the ratio to the old policy is clipped, and a KL term pulls back to the reference." },
  { id: "trpo", name: "TRPO", stroke: "stroke-warning", fill: "fill-warning", note: "take the natural-gradient direction and scale it so the KL step is exactly δ. Principled, and expensive." },
  { id: "dpo", name: "DPO", stroke: "stroke-success", fill: "fill-success", note: "no reward model and no sampling: a pair (better, worse) and one loss on the log-ratio against the reference." },
  { id: "grpo", name: "GRPO", stroke: "stroke-purple", fill: "fill-purple", note: "no value head: the advantage is (r − mean) / std inside a sampled group; PPO's clip is kept." },
];
const barClass: Record<RuleId, string> = { pg: "bg-ink-faint", ppo: "bg-info", trpo: "bg-warning", dpo: "bg-success", grpo: "bg-purple" };

const SIDE = 250;
const CX = 150;
const CY = 158;
const corners: [number, number][] = [0, 1, 2].map((i) => {
  const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return [CX + (SIDE / 2) * Math.cos(ang), CY + (SIDE / 2) * Math.sin(ang)];
});
const toXY = (p: Probs): [number, number] => [0, 1, 2].reduce<[number, number]>((a, i) => [a[0] + p[i] * corners[i][0], a[1] + p[i] * corners[i][1]], [0, 0]);

/** The same starting policy over three answers, moved by five different rules (lesson D6). */
export default function D6Bench() {
  const [lr, setLr] = useState(0.6);
  const [beta, setBeta] = useState(0.06);
  const [clip, setClip] = useState(0.2);
  const [group, setGroup] = useState(8);
  const [delta, setDelta] = useState(0.01);
  const results = useMemo(
    () =>
      METHODS.map((m) => {
        const r = runRule(m.id, STEPS, { lr, beta, clip, group, delta, seed: 3 }, K_PPO);
        return { m, path: r.path, final: r.path[STEPS], step: Math.max(...r.steps.map((s) => s.moved)), clipped: r.clipped };
      }),
    [lr, beta, clip, group, delta],
  );
  const start = toXY([1 / 3, 1 / 3, 1 / 3]);
  return (
    <FigureFrame
      id="d6-bench"
      title="Five objectives, one policy"
      tag="Computed live"
      caption="The same starting policy over three answers, moved by five different rules. The triangle is every possible policy; the path is where each rule takes it. They agree about the destination and disagree about how to get there safely."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="step size" value={lr} min={0.1} max={1.5} step={0.05} onChange={setLr} labelWidth="w-24" />
          <Slider label="β (KL / DPO)" value={beta} min={0} max={0.6} step={0.02} onChange={setBeta} labelWidth="w-24" />
          <Slider label="PPO clip ε" value={clip} min={0.05} max={0.6} step={0.01} onChange={setClip} labelWidth="w-24" />
          <Slider label="GRPO group" value={group} min={2} max={24} step={1} digits={0} onChange={setGroup} labelWidth="w-24" />
          <Slider label="TRPO δ" value={delta} min={0.002} max={0.08} step={0.002} digits={3} onChange={setDelta} labelWidth="w-24" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
          <svg viewBox="0 0 300 300" role="img" aria-label="The simplex of policies over three answers, with the path each rule takes" className="mx-auto w-full max-w-[300px]">
            <polygon points={corners.map((c) => c.join(",")).join(" ")} fill="none" strokeWidth="1.2" className="stroke-border" />
            <circle cx={start[0]} cy={start[1]} r="3.6" className="fill-ink" />
            <text x={start[0] + 7} y={start[1] + 12} className="fill-ink-soft text-[10px]">
              start
            </text>
            {results.map((r) => {
              const f = toXY(r.final);
              return (
                <g key={r.m.id} data-path={r.m.id}>
                  <polyline fill="none" strokeWidth="1.8" className={r.m.stroke} points={r.path.map((p) => toXY(p).map((v) => v.toFixed(1)).join(",")).join(" ")} />
                  <circle cx={f[0]} cy={f[1]} r="4.2" className={r.m.fill} />
                </g>
              );
            })}
            {["A", "B", "C"].map((nm, i) => {
              // pushed outward along the corner's own direction, past the paths' end points, and drawn last
              const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
              return (
                <text key={nm} x={corners[i][0] + 19 * Math.cos(ang)} y={corners[i][1] + 19 * Math.sin(ang)} textAnchor="middle" dominantBaseline="central" className={`text-[13px] font-bold ${i === 0 ? "fill-info" : "fill-ink-soft"}`}>
                  {nm}
                </text>
              );
            })}
          </svg>
          <table className="w-full text-[12px]" data-testid="bench-table">
            <thead>
              <tr className="text-left text-ink-soft">
                <th className="pb-1 font-semibold">rule</th>
                <th className="pb-1 text-right font-semibold">P(A)</th>
                <th className="pb-1 pl-3 font-semibold">largest step (KL)</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.m.id} className="align-top">
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1.5 font-semibold text-ink">
                      <span className={`inline-block size-2 rounded-sm ${barClass[r.m.id]}`} />
                      {r.m.name}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-4 font-normal text-ink-soft">
                      {r.m.id === "ppo" ? `ratio to a policy refreshed every ${K_PPO} steps, clipped at 1 ± ε. The clip bound on ${r.clipped} of ${STEPS * 3} action-terms.` : r.m.note}
                    </span>
                  </td>
                  <td className="py-1.5 text-right font-mono whitespace-nowrap text-ink" data-testid={`bench-pa-${r.m.id}`}>
                    {fmt(100 * r.final[0], 1)} %
                  </td>
                  <td className="py-1.5 pl-3">
                    <span className="flex items-center gap-1.5">
                      <span className={`inline-block h-2.5 rounded-sm ${r.step > 0.25 ? "bg-danger" : barClass[r.m.id]}`} style={{ width: `${Math.max(2, Math.min(1, r.step / 0.35) * 70)}px` }} />
                      <span className="font-mono text-[11px] text-ink-soft" data-testid={`bench-kl-${r.m.id}`}>
                        {fmt(r.step, 3)}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </FigureFrame>
  );
}

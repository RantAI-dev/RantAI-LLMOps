"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { judgeData, judgeRun } from "@/modules/learn/lib/applied";

type Row = { name: string; v: number; ci: readonly [number, number]; cls: string };

const pts = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${(100 * v).toFixed(d)} pts`;
const P5_DEFAULT_SEED = 8;

/** A judge with two thumbs on the scale: position and verbosity bias in a simulated pairwise judge (lesson P5). */
export default function P5Judge() {
  const [pos, setPos] = useState(0.6);
  const [len, setLen] = useState(0.8);
  const [skill, setSkill] = useState(2);
  const [N, setN] = useState(200);
  const [seed, setSeed] = useState(P5_DEFAULT_SEED);
  const data = useMemo(() => judgeData(N, seed), [N, seed]);
  const r = useMemo(() => judgeRun(data, { skill, pos, len }), [data, skill, pos, len]);
  const groups: [string, Row[]][] = [
    ["Which system wins? (share of pairs X wins)", [
      { name: "the truth", v: r.truth, ci: r.truthCI, cls: "bg-success" },
      { name: "judge, one random order", v: r.one, ci: r.oneCI, cls: "bg-primary" },
      { name: "judge, both orders averaged", v: r.both, ci: r.bothCI, cls: "bg-info" },
    ]],
    ["Is the judge right on a pair?", [
      { name: "agrees with the truth", v: r.agree1, ci: r.agree1CI, cls: "bg-primary" },
      { name: `longer answer better (${r.lbN} pairs)`, v: r.longerBetter, ci: r.lbCI, cls: "bg-purple" },
      { name: `longer answer worse (${r.lwN} pairs)`, v: r.longerWorse, ci: r.lwCI, cls: "bg-warning" },
    ]],
    ["Does the order matter?", [{ name: "prefers whichever is shown first", v: r.first, ci: r.firstCI, cls: "bg-purple" }]],
  ];
  const judgeSaysX = r.both > 0.5;
  const truthX = r.truth > 0.5;
  const sure = r.bothCI[0] > 0.5 || r.bothCI[1] < 0.5;
  const verdict = !sure
    ? "The judge cannot separate the systems: its interval straddles 50 %."
    : judgeSaysX === truthX
      ? `The judge picks ${judgeSaysX ? "X" : "Y"}, and so does the truth.`
      : `The judge picks ${judgeSaysX ? "X" : "Y"} with confidence — and the truth is ${truthX ? "X" : "Y"}. A tight interval around the wrong answer.`;
  const vc = !sure ? "text-ink-soft" : judgeSaysX === truthX ? "text-success" : "text-danger";
  return (
    <FigureFrame
      id="p5-judge"
      title="A judge with two thumbs on the scale"
      tag="Computed live"
      caption="Two systems answer the same prompts. **X** is slightly better on average; **Y** writes about 90 words more. A simulated judge prefers the answer shown first with log-odds **κ × (quality gap) + γ_pos + γ_len × (length gap / 100)** — skill, position bias and verbosity bias. Each row is a share with its 95 % interval. Raise the verbosity bias until the judge crowns the wrong system; then compare one order with both orders."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="γ_pos position bias" value={pos} min={-1} max={2} step={0.05} onChange={setPos} labelWidth="w-40" />
          <Slider label="γ_len verbosity bias" value={len} min={0} max={2} step={0.05} onChange={setLen} labelWidth="w-40" />
          <Slider label="κ judge skill" value={skill} min={0.5} max={4} step={0.1} digits={1} onChange={setSkill} labelWidth="w-40" />
          <Slider label="pairs" value={N} min={50} max={400} step={50} digits={0} onChange={setN} labelWidth="w-40" />
          <div>
            <FigButton onClick={() => setSeed((s) => s + 1)}>New sample</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="space-y-3" data-testid="p5-rows">
            {groups.map(([g, rows]) => (
              <div key={g}>
                <p className="mb-1 text-[11px] font-semibold text-ink">{g}</p>
                {rows.map((row) => (
                  <div key={row.name} className="flex items-center gap-2 py-0.5 text-[11px]" data-row={row.name}>
                    <span className="w-52 shrink-0 text-ink-soft">{row.name}</span>
                    <span className="relative h-3 flex-1 rounded-sm bg-surface-2">
                      <span className={`absolute left-0 top-0 h-3 rounded-sm opacity-80 ${row.cls}`} style={{ width: `${100 * (Number.isNaN(row.v) ? 0 : row.v)}%` }} />
                      <span className="absolute top-0.5 h-2 w-px bg-ink" style={{ left: "50%" }} />
                      <span className="absolute top-1 h-1 bg-ink" style={{ left: `${100 * row.ci[0]}%`, width: `${100 * Math.max(0, row.ci[1] - row.ci[0])}%` }} />
                    </span>
                    <span className="w-10 shrink-0 text-right font-mono text-ink">{Number.isNaN(row.v) ? "–" : `${(100 * row.v).toFixed(0)}%`}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="space-y-2 text-[12px]" data-testid="p5-readout">
            <p className="text-[11px] font-semibold text-ink">what the judge&apos;s bias did</p>
            <div className="flex justify-between gap-3">
              <span className="text-ink-soft">verdicts that flip when swapped</span>
              <span className="font-mono font-semibold text-ink" data-testid="p5-flips">{`${(100 * r.flips).toFixed(0)} %`}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-ink-soft">measured position bias</span>
              <span className="font-mono font-semibold text-ink">{pts(r.first - 0.5)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-ink-soft">accuracy gap, longer better − worse</span>
              <span className="font-mono font-semibold text-ink">{pts(r.longerBetter - r.longerWorse)}</span>
            </div>
            <p className={`pt-2 text-[11.5px] font-semibold ${vc}`} data-testid="p5-verdict">{verdict}</p>
            <p className="text-[10.5px] text-ink-soft">Swapping the order and averaging cancels position bias. Nothing about the order cancels verbosity bias: it is in the judge, not in the presentation.</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

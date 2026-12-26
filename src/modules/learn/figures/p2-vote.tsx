"use client";

import { useMemo, useState } from "react";

import { Seg, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { N_GRID, majorityAcc, passAt, verifierAcc } from "@/modules/learn/lib/applied";

const pct = (v: number) => `${(100 * v).toFixed(1)} %`;

/** Sampling n answers: vote, verify, or just hope (lesson P2). */
export default function P2Vote() {
  const [p, setP] = useState(0.4);
  const [m, setM] = useState<"1" | "3" | "10">("3");
  const [d, setD] = useState(1.5);
  const [n, setN] = useState(8);
  const [L, setL] = useState(400);
  const mm = Number(m);
  const curves = useMemo(
    () => ({
      maj: N_GRID.map((k) => [Math.log2(k), majorityAcc(p, k, mm)] as [number, number]),
      ver: N_GRID.map((k) => [Math.log2(k), verifierAcc(p, k, d)] as [number, number]),
      pass: N_GRID.map((k) => [Math.log2(k), passAt(p, k)] as [number, number]),
    }),
    [p, mm, d],
  );
  const at = useMemo(() => ({ maj: majorityAcc(p, n, mm), ver: verifierAcc(p, n, d), pass: passAt(p, n) }), [p, n, mm, d]);
  const toks = n * L;
  const gain = at.maj - p;
  const msg =
    mm === 1 && p < 0.5
      ? "With one wrong answer and p below a half, the wrong answer is the majority: voting converges on it."
      : at.ver > at.maj + 0.02
        ? "The verifier beats the vote here: it can pick a right answer that is in the minority."
        : "The vote is close to the verifier: the right answer is usually the most common one.";
  const rows: [string, string, string][] = [
    ["one sample", pct(p), "text-ink-soft"],
    ["majority of n", pct(at.maj), "text-warning"],
    [`best-of-n, d′ = ${d.toFixed(1)}`, pct(at.ver), "text-info"],
    ["any sample right (pass@n)", pct(at.pass), "text-success"],
  ];
  const tick = (v: number) => String(2 ** v);
  return (
    <FigureFrame
      id="p2-vote"
      title="Sampling n answers: vote, verify, or just hope"
      tag="Computed live"
      caption="Each sample is right with probability **p**; a wrong one lands on one of **m** wrong answers. The amber curve is **majority vote** (self-consistency), exact from the multinomial. The blue curve is **best-of-n** with a verifier that scores right answers d′ standard deviations higher. The green dashed curve is the ceiling: the chance that *any* sample is right. Cost grows linearly in n for all three."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="p (one sample right)" value={p} min={0.05} max={0.95} step={0.01} onChange={setP} labelWidth="w-40" />
          <Seg label="wrong answers" value={m} onChange={setM} options={(["1", "3", "10"] as const).map((v) => ({ id: v, label: v }))} labelWidth="w-40" />
          <Slider label="verifier d′" value={d} min={0} max={4} step={0.1} digits={1} onChange={setD} labelWidth="w-40" />
          <Slider label="samples n" value={n} min={1} max={64} step={1} digits={0} onChange={setN} labelWidth="w-40" />
          <Slider label="tokens per sample" value={L} min={100} max={2000} step={50} digits={0} onChange={setL} labelWidth="w-40" />
        </div>
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div>
            <LinePlot
              frame={{ w: 520, h: 280, l: 52, r: 12, t: 14, b: 38 }}
              x={[0, 6]}
              y={[0, 1.04]}
              xTicks={[0, 1, 2, 3, 4, 5, 6]}
              yTicks={[0, 0.25, 0.5, 0.75, 1]}
              xFormat={tick}
              yFormat={(v) => `${(100 * v).toFixed(0)}%`}
              xLabel="samples n (log scale)"
              yLabel="accuracy"
              label="Accuracy against the number of samples for majority vote, best-of-n with a verifier and pass at n"
              series={[
                { points: [[0, p], [6, p]], className: "stroke-ink-soft", dash: "3 3", width: 1.2 },
                { points: curves.pass, className: "stroke-success", dash: "5 3", width: 1.8 },
                { points: curves.ver, className: "stroke-info", width: 2.2 },
                { points: curves.maj, className: "stroke-warning", width: 2.4 },
              ]}
            >
              {(sc) => (
                <g>
                  <line x1={sc.X(Math.log2(n))} x2={sc.X(Math.log2(n))} y1={sc.Y(0)} y2={sc.Y(1.04)} className="stroke-ink-faint" strokeDasharray="2 3" />
                  {(
                    [
                      [at.maj, "fill-warning"],
                      [at.ver, "fill-info"],
                      [at.pass, "fill-success"],
                    ] as const
                  ).map(([v, cls], i) => (
                    <circle key={i} cx={sc.X(Math.log2(n))} cy={sc.Y(v)} r={4} className={cls} />
                  ))}
                </g>
              )}
            </LinePlot>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-ink-soft">
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-warning align-middle" />majority vote</span>
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-info align-middle" />best-of-n, verifier</span>
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-success align-middle" />any sample right</span>
              <span><span className="mr-1 inline-block h-0.5 w-4 bg-ink-soft align-middle" />one sample</span>
            </div>
          </div>
          <div className="space-y-2 text-[12px]" data-testid="p2-readout">
            <p className="text-[11px] font-semibold text-ink">{`at n = ${n}, p = ${p.toFixed(2)}, ${mm} wrong answer${mm > 1 ? "s" : ""}`}</p>
            {rows.map(([k2, v, cls]) => (
              <div key={k2} className="flex justify-between gap-3">
                <span className="text-ink-soft">{k2}</span>
                <span className={`font-mono font-bold ${cls}`}>{v}</span>
              </div>
            ))}
            <div className="flex justify-between gap-3 pt-2">
              <span className="text-ink-soft">tokens generated</span>
              <span className="font-mono font-semibold text-ink">{toks.toLocaleString("en-GB")}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-ink-soft">vote gain per 1 000 extra tokens</span>
              <span className="font-mono font-semibold text-ink">{n > 1 ? `${gain >= 0 ? "+" : ""}${((100 * gain) / (((n - 1) * L) / 1000)).toFixed(2)} pts` : "–"}</span>
            </div>
            <p className="pt-2 text-[10.5px] text-ink-soft" data-testid="p2-msg">{msg}</p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useMemo, useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { calibrationBins, heldOutPredictions } from "@/modules/learn/lib/interp";

const S = 260;
const PAD = { l: 44, t: 14, r: 14, b: 40 };

/** Every prediction on held-out text, binned by stated confidence and compared with how often it was right (lesson F4). */
export default function F4Calib() {
  const [bins, setBins] = useState(10);
  const preds = useMemo(() => heldOutPredictions(PARAMS), []);
  const cal = useMemo(() => calibrationBins(preds, bins), [preds, bins]);
  const live = cal.rows.filter((r) => r.n);
  const top = live[live.length - 1];
  const over = live.reduce((q, r) => q + r.n * (r.confidence - r.accuracy), 0) > 0;
  const maxN = Math.max(...live.map((r) => r.n), 1);
  const X = (v: number) => PAD.l + v * S;
  const Y = (v: number) => PAD.t + (1 - v) * S;
  const verdict =
    cal.ece < 0.05
      ? "A language model's token probabilities are reasonably calibrated. Its answers are another matter — nothing in training scores it for saying “I do not know”."
      : `This small model is ${over ? "over" : "under"}-confident: in its highest bin it says ${fmt(100 * top.confidence, 0)} % and is right ${fmt(100 * top.accuracy, 0)} % of the time.`;
  return (
    <FigureFrame
      id="f4-calib"
      title="Is its confidence worth anything?"
      tag="Computed live"
      caption="Every prediction the course's model makes over a held-out text, binned by the probability it gave its own top choice and compared with how often that choice was right. On the diagonal, a stated 70 % means seven times in ten. **This is counted, not simulated.**"
    >
      <div className="space-y-4">
        <Slider label="bins" value={bins} min={5} max={20} step={1} digits={0} onChange={setBins} labelWidth="w-10" className="max-w-xs" />
        <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
          <svg viewBox={`0 0 ${PAD.l + S + PAD.r} ${PAD.t + S + PAD.b}`} role="img" aria-label="Reliability diagram: how often the model was right against the probability it stated" className="mx-auto w-full max-w-[340px]">
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={PAD.l + S} y1={Y(v)} y2={Y(v)} className="stroke-border" strokeDasharray="3 3" />
                <line x1={X(v)} x2={X(v)} y1={PAD.t} y2={PAD.t + S} className="stroke-border" strokeDasharray="3 3" />
                <text x={PAD.l - 6} y={Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
                  {Math.round(v * 100)}%
                </text>
                <text x={X(v)} y={PAD.t + S + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
                  {Math.round(v * 100)}%
                </text>
              </g>
            ))}
            <text x={PAD.l + S / 2} y={PAD.t + S + 30} textAnchor="middle" className="fill-ink-soft text-[10px]">
              the model said
            </text>
            <text x={PAD.l} y={PAD.t - 3} className="fill-ink-soft text-[10px]">
              it was right this often
            </text>
            <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} className="stroke-ink-faint" strokeDasharray="5 4" strokeWidth="1.2" />
            {live.map((r) => (
              <g key={r.lo} data-bin={r.lo.toFixed(2)}>
                <line x1={X(r.confidence)} x2={X(r.confidence)} y1={Y(r.confidence)} y2={Y(r.accuracy)} strokeWidth="1.2" className={r.accuracy < r.confidence ? "stroke-danger" : "stroke-success"} />
                <circle cx={X(r.confidence)} cy={Y(r.accuracy)} r={3 + 5 * (r.n / maxN)} className={r.accuracy < r.confidence ? "fill-danger" : "fill-success"} />
              </g>
            ))}
          </svg>
          <div className="space-y-3 text-[12px]">
            <dl className="space-y-1.5">
              {[
                ["on the diagonal", "the confidence means what it says"],
                ["below it", "over-confident: it claims more than it delivers"],
                ["above it", "under-confident"],
                ["dot size", "how many predictions landed in that bin"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="font-semibold text-ink">{k}</dt>
                  <dd className="text-ink-soft">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[13px] text-ink" aria-live="polite" data-testid="calib-readout">
              {`expected calibration error ${fmt(100 * cal.ece, 1)} points over ${cal.total.toLocaleString("en-US")} predictions`}
            </p>
            <p className="leading-5 text-ink-soft" data-testid="calib-verdict">
              {verdict}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

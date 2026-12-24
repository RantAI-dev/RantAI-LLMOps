"use client";

import { useDeferredValue, useMemo, useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { plotScales } from "@/modules/learn/figures/line-plot";
import { EVAL_RUNS, EvalTask } from "@/modules/learn/lib/rlvr";

const FRAME = { w: 440, h: 230, l: 44, r: 14, t: 16, b: 30 };

/** The same model on the same task, twenty independent runs: the spread is the width of what you actually know (lesson D9). */
export default function D9Eval() {
  const [n, setN] = useState(20);
  const [temp, setTemp] = useState(0.9);
  const t = useDeferredValue(temp);
  const per = useDeferredValue(n);
  // items already drawn for a temperature are kept, so moving the item slider only adds the new ones
  const task = useMemo(() => new EvalTask(PARAMS, t), [t]);
  const res = useMemo(() => task.result(per), [task, per]);
  const s = plotScales(FRAME, [0, EVAL_RUNS + 1], [0, 1]);
  const hi = Math.min(1, res.mean + 1.96 * res.se);
  const lo = Math.max(0, res.mean - 1.96 * res.se);
  const best = Math.max(...res.runs);
  const worst = Math.min(...res.runs);
  const rows: [string, string][] = [
    [`mean of ${EVAL_RUNS} runs`, `${fmt(100 * res.mean, 1)} %`],
    ["spread between runs", `± ${fmt(100 * res.sd, 1)} points`],
    [`one run of ${res.per}`, `± ${fmt(100 * 1.96 * res.se, 1)} points`],
    ["best run", `${fmt(100 * best, 1)} %`],
    ["worst run", `${fmt(100 * worst, 1)} %`],
  ];
  return (
    <FigureFrame
      id="d9-eval"
      title="One run is not a number"
      tag="Computed live"
      caption="The same model, the same task, twenty independent runs. The spread is not noise to be averaged away quietly. It is the width of what you actually know. A difference smaller than this interval is not a result, and a benchmark table without one is not evidence."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="items per run" value={n} min={5} max={60} step={5} digits={0} onChange={setN} labelWidth="w-28" />
          <Slider label="temperature" value={temp} min={0.1} max={1.4} step={0.05} onChange={setTemp} labelWidth="w-24" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_270px]">
          <svg viewBox={`0 0 ${FRAME.w} ${FRAME.h}`} role="img" aria-label="Score of each of twenty runs, with the mean and the interval of one run" className="w-full">
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={FRAME.l} x2={FRAME.w - FRAME.r} y1={s.Y(v)} y2={s.Y(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
                <text x={FRAME.l - 6} y={s.Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
                  {Math.round(v * 100)}%
                </text>
              </g>
            ))}
            {[1, 5, 10, 15, 20].map((v) => (
              <text key={v} x={s.X(v)} y={FRAME.h - FRAME.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
                {v}
              </text>
            ))}
            <text x={FRAME.w / 2} y={FRAME.h - 3} textAnchor="middle" className="fill-ink-soft text-[10px]">
              run
            </text>
            <text x={FRAME.l} y={FRAME.t - 4} className="fill-ink-soft text-[10px]">
              score
            </text>
            <rect x={FRAME.l + 1} y={s.Y(hi)} width={FRAME.w - FRAME.l - FRAME.r - 2} height={Math.max(1, s.Y(lo) - s.Y(hi))} className="fill-info/15" data-testid="eval-band" />
            <line x1={FRAME.l + 1} x2={FRAME.w - FRAME.r - 1} y1={s.Y(res.mean)} y2={s.Y(res.mean)} strokeWidth="1.4" className="stroke-info" />
            {res.runs.map((v, i) => (
              <circle key={i} cx={s.X(i + 1)} cy={s.Y(v)} r="3.4" className="fill-purple" />
            ))}
          </svg>
          <div>
            <dl className="space-y-1.5 text-[13px]" aria-live="polite" data-testid="eval-readout">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="font-mono whitespace-nowrap text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-[11px] leading-5 text-ink-soft">
              {`The task: carry on from the end of a sentence and write a well-formed one, person, verb, \u201cthe\u201d, object. The best and worst runs differ by ${fmt(100 * (best - worst), 0)}\u00a0points and nothing changed between them but the seed. More items per run narrow the band, slowly, as the square root of the count. About half the model\u2019s documents are ledgers, so even a perfect model scores well under 100\u00a0% here; the spread between runs is the point, not the level.`}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

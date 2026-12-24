"use client";

import { useDeferredValue, useMemo, useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { RLVR, drawAll, summarise } from "@/modules/learn/lib/rlvr";

const ROWS = 12;

/** Sample several answers from the course's model, check each by machine, and read the pass rate and pass@k (lesson D7). */
export default function D7Rlvr() {
  const [temp, setTemp] = useState(0.9);
  const [k, setK] = useState(8);
  const t = useDeferredValue(temp);
  const all = useMemo(() => drawAll(PARAMS, t), [t]);
  const res = useMemo(() => summarise(all, k), [all, k]);
  const atK = res.curve[k - 1];
  return (
    <FigureFrame
      id="d7-rlvr"
      title="When the reward can simply be checked"
      tag="Computed live"
      caption="Sample several answers, check each one by machine, and learn from the verdicts. Here the checker is the world's grammar (name, verb, the, object) and the sampler is the course's model at the temperature you choose. The bars are measured by drawing and checking; no reward model is involved anywhere."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="temperature" value={temp} min={0.2} max={1.6} step={0.05} onChange={setTemp} labelWidth="w-24" />
          <Slider label="samples per prompt" value={k} min={1} max={16} step={1} digits={0} onChange={setK} labelWidth="w-36" />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-1.5 text-[12px] font-semibold text-ink">drawn answers, and the checker&apos;s verdict</p>
            <ul className="space-y-1" data-testid="rlvr-rows">
              {res.rows.slice(0, ROWS).map((r) => (
                <li key={`${r.prompt}-${r.draw}`} className="flex items-center gap-2 font-mono text-[12px]">
                  <span className={`inline-block size-2 shrink-0 rounded-full ${r.ok ? "bg-success" : "bg-danger"}`} aria-label={r.ok ? "passes" : "fails"} />
                  <span className={r.ok ? "text-ink" : "text-ink-soft"}>{r.words.join(" ")}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-1 text-[12px] font-semibold text-ink">pass@k: the chance at least one of k draws is correct (unbiased estimate from all 16 draws)</p>
            <LinePlot
              frame={{ w: 400, h: 200, l: 36, r: 12, t: 12, b: 28 }}
              x={[1, 16]}
              y={[0, 1.05]}
              xTicks={[1, 4, 8, 12, 16]}
              yTicks={[0, 0.5, 1]}
              yFormat={(v) => `${Math.round(v * 100)}%`}
              xLabel="k"
              label="pass at k against k"
              series={[{ points: res.curve, className: "stroke-info" }]}
            >
              {(s) => <circle cx={s.X(atK[0])} cy={s.Y(atK[1])} r="4.4" className="fill-info" />}
            </LinePlot>
          </div>
        </div>
        <p className="text-[12px] leading-5 text-ink" aria-live="polite" data-testid="rlvr-readout">
          {`${fmt(100 * res.rate, 0)}\u00a0% of all ${RLVR.prompts * RLVR.draws} draws pass (${RLVR.prompts} prompts × ${RLVR.draws} draws) · pass@${k} = ${fmt(100 * atK[1], 0)}\u00a0%: the expected share of prompts with at least one correct answer among ${k} draws`}
        </p>
        <p className="text-[11px] leading-5 text-ink-soft">
          Each prompt is a finished sentence, so the model writes either a new sentence the checker accepts or one of the corpus&apos;s other shape, a ledger (&ldquo;ledger : …&rdquo;), which it does not. At a very low temperature the model almost always starts a ledger and nothing passes; more temperature lets the sentences through.
        </p>
      </div>
    </FigureFrame>
  );
}

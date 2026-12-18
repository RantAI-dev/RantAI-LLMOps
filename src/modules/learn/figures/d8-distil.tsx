"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { CFG, PARAMS, runText, topWords, word } from "@/modules/learn/figures/micro/model";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";
import { DISTILL, DistillRun } from "@/modules/learn/lib/distill";
import { softmaxRow } from "@/modules/learn/lib/micro";

const PROMPT = "ana reads the";
const BUDGET_MS = 40;

/** Two identical small students, one taught the right answer only and one the teacher's whole distribution (lesson D8). */
export default function D8Distil() {
  const [temp, setTemp] = useState(1.5);
  const [run, setRun] = useState(() => new DistillRun(PARAMS));
  const [running, setRunning] = useState(false);
  const [, setFrame] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const tempRef = useRef(temp);
  useEffect(() => {
    tempRef.current = temp;
  });

  const tick = useCallback(() => {
    const t0 = performance.now();
    while (performance.now() - t0 < BUDGET_MS && !run.done) run.one(tempRef.current);
    if (run.done) setRunning(false);
    setFrame((f) => f + 1);
  }, [run]);
  useFrameLoop(running, tick, root);

  const reset = () => {
    setRunning(false);
    setRun(new DistillRun(PARAMS));
  };
  // what the teacher says after the prompt, softened by the temperature
  const teacher = useMemo(() => {
    const tr = runText(PROMPT);
    const last = tr.T - 1;
    const scaled = new Float64Array(CFG.vocab);
    for (let v = 0; v < CFG.vocab; v++) scaled[v] = tr.logits[last * CFG.vocab + v] / temp;
    const q = softmaxRow(scaled);
    return topWords(q, 7);
  }, [temp]);
  const h = run.hard.hist;
  const s = run.soft.hist;
  const hl = h[h.length - 1];
  const sl = s[s.length - 1];
  const ymax = Math.max(1.2, ...h.slice(0, 3).map((p) => p[1]), ...s.slice(0, 3).map((p) => p[1]));
  return (
    <FigureFrame
      id="d8-distil"
      title="Learning from a teacher's whole answer"
      tag="Computed live"
      caption="Two identical small students, trained here from scratch on the same text. One is shown only the right answer; the other is shown the teacher's whole distribution, softened by a temperature. The second learns faster from the same data."
    >
      <div ref={root} className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Slider className="min-w-[260px] flex-1" label="temperature" value={temp} min={1} max={5} step={0.25} onChange={setTemp} labelWidth="w-24" />
          <FigButton onClick={() => setRunning((r) => !r && !run.done)} pressed={running} label={running ? "Pause" : "Train both"}>
            {running ? "Pause" : "Train both"}
          </FigButton>
          <FigButton onClick={reset} label="Reset">
            Reset
          </FigButton>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <LinePlot
              frame={{ w: 420, h: 230, l: 40, r: 12, t: 14, b: 32 }}
              x={[0, DISTILL.steps]}
              y={[0, ymax]}
              xTicks={[0, 200, 400, 600]}
              yTicks={[0, 1, 2, 3, 4].filter((v) => v <= ymax)}
              xLabel="step"
              yLabel="loss on held-out text"
              label="Held-out loss of the two students against step"
              series={[
                { points: h, className: "stroke-ink-faint", width: 1.8 },
                { points: s, className: "stroke-info", width: 1.8 },
              ]}
            />
            <p className="flex gap-4 text-[11px] text-ink-soft">
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-ink-faint align-middle" />
                the right answer only
              </span>
              <span>
                <span className="mr-1 inline-block h-0.5 w-4 bg-info align-middle" />
                the teacher&apos;s distribution
              </span>
            </p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-ink">what the teacher says after “{PROMPT}”</p>
            <ul className="mt-2 space-y-1.5" data-testid="distil-teacher">
              {teacher.map((w, i) => (
                <li key={w.id} className="flex items-center gap-2 text-[11px]">
                  <span className={`w-14 shrink-0 text-right ${i === 0 ? "text-ink" : "text-ink-soft"}`}>{word(w.id)}</span>
                  <span className={`inline-block h-2.5 rounded-sm ${i === 0 ? "bg-info" : "bg-purple/60"}`} style={{ width: `${Math.max(2, w.p * 200)}px` }} />
                  <span className="font-mono text-ink-soft">{fmt(100 * w.p, 1)} %</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[12px] text-ink" aria-live="polite" data-testid="distil-status">
              {hl && sl ? `after ${run.step} steps: hard label ${fmt(hl[1], 3)} · teacher ${fmt(sl[1], 3)}` : "press Train both"}
            </p>
            <p className="mt-2 text-[11px] leading-5 text-ink-soft">
              At temperature {fmt(temp)} the teacher&apos;s answer still ranks the words it rejected, and that ranking is what the student gets for free. The students are half the teacher&apos;s width (16 dimensions, 2 heads) and both are scored on plain next-word loss. A student trained on a heavily flattened target learns a flatter distribution than the text has, so a very high temperature stops helping; try 1 to 2 as well as the high end.
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}

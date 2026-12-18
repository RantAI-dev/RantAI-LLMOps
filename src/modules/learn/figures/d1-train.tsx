"use client";

import { useCallback, useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { useFrameLoop } from "@/modules/learn/figures/use-frame-loop";
import { microParamCount } from "@/modules/learn/lib/micro";
import { PRETRAIN, PretrainSession, SAMPLE_AT, SAMPLE_PROMPT } from "@/modules/learn/lib/pretrain";

const PROMPT = SAMPLE_PROMPT;
const BUDGET_MS = 40;

/** The course's micro transformer trained from a random start, in the browser, on the course's corpus (lesson D1). */
export default function D1Train() {
  const [lr, setLr] = useState(0.003);
  const [session, setSession] = useState(() => new PretrainSession(0.003));
  const [running, setRunning] = useState(false);
  const [, setFrame] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const { run, samples } = session;

  const tick = useCallback(() => {
    session.advance(BUDGET_MS);
    if (session.run.done) setRunning(false);
    setFrame((f) => f + 1);
  }, [session]);
  useFrameLoop(running, tick, root);

  const reset = () => {
    setRunning(false);
    setSession(new PretrainSession(lr));
  };
  const onLr = (v: number) => {
    setLr(v);
    session.setPeak(v);
  };
  const hist = run.history;
  const ymax = Math.max(1.2, hist.length ? Math.min(hist[0][1], 6) : 4);

  return (
    <FigureFrame
      id="d1-train"
      title="Pretraining, from nothing, here"
      tag="Computed live"
      caption="The course's micro transformer with random weights, trained on its corpus by the loop from lesson A4. Watch the loss fall and the samples turn from noise into sentences of this little world. Nothing is pre-computed; press Train."
    >
      <div ref={root} className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <FigButton onClick={() => setRunning((r) => !r && !run.done)} pressed={running} label={running ? "Pause" : "Train"}>
            {running ? "Pause" : "Train"}
          </FigButton>
          <FigButton onClick={reset} label="Reset">
            Reset
          </FigButton>
          <Slider className="min-w-[260px] flex-1" label="learning rate" value={lr} min={0.001} max={0.02} step={0.001} digits={3} onChange={onLr} labelWidth="w-24" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div>
            <p className="font-mono text-[12px] text-ink" data-testid="train-readout" aria-live="off">
              loss {Number.isFinite(run.loss) ? fmt(run.loss, 3) : "-"} · perplexity {Number.isFinite(run.loss) ? fmt(Math.exp(run.loss), 2) : "-"}
              <br />
              learning rate {fmt(run.lr, 4)}
            </p>
            <div className="relative">
              <LinePlot
                frame={{ w: 440, h: 230, l: 38, r: 12, t: 14, b: 30 }}
                x={[0, PRETRAIN.steps]}
                y={[0, ymax]}
                xTicks={[0, 500, 1000, 1500]}
                yTicks={[0, 1, 2, 3, 4, 5, 6].filter((v) => v <= ymax)}
                xLabel="step"
                yLabel="loss"
                label="Training loss against step"
                series={[{ points: hist, className: "stroke-info" }]}
              />
              {run.step === 0 ? <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] font-semibold text-ink-soft">press Train</p> : null}
            </div>
            <p className="font-mono text-[11px] text-ink-soft" data-testid="train-progress">
              step {run.step} of {run.total} · {run.tokensSeen.toLocaleString("en-US")} tokens seen · {fmt(session.elapsed, 1)} s of processor time
            </p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-ink">“{PROMPT} …” as the model learns</p>
            <ol className="mt-2 min-h-[370px] space-y-1.5" data-testid="train-samples">
              {samples.map((s, i) => (
                <li key={s.step} className={i === 0 ? "text-ink" : "text-ink-soft"} style={{ opacity: i === 0 ? 1 : Math.max(0.5, 0.9 - 0.06 * i) }}>
                  <span className="text-[10px] text-ink-faint">
                    step {s.step}
                    {s.loss !== null ? ` · loss ${fmt(s.loss, 2)}` : ""}
                  </span>
                  <br />
                  <span className={`font-mono text-[12px] ${i === 0 ? "text-info" : ""}`}>{s.text}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <p className="text-[12px] leading-5 text-ink-soft">
          The model is the one track C takes apart ({run.cfg.layers} blocks, {run.cfg.heads} heads, {run.cfg.dim} dimensions, {microParamCount(run.cfg).toLocaleString("en-US")} parameters), here run for {PRETRAIN.steps.toLocaleString("en-US")} steps of {PRETRAIN.batch} windows instead of the thousands it was given. A sample is drawn at steps {SAMPLE_AT.join(", ")}. Training runs in short bursts, only while the figure is on screen.
        </p>
      </div>
    </FigureFrame>
  );
}

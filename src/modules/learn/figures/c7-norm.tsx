"use client";

import { useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const EPS = 1e-5;
const START = [2.0, -1.0, 0.5, 3.0, -0.5, 1.5];

/** RMS normalisation of a short vector the reader can edit. */
export default function C7Norm() {
  const [v, setV] = useState<number[]>(START);
  const [gain, setGain] = useState(1);
  const ms = v.reduce((a, b) => a + b * b, 0) / v.length;
  const rms = Math.sqrt(ms + EPS);
  const out = v.map((a) => (a / rms) * gain);
  const outRms = Math.sqrt(out.reduce((a, b) => a + b * b, 0) / out.length);
  const scale = (f: number) => setV((cur) => cur.map((a) => a * f));
  const maxAbs = Math.max(1, ...v.map(Math.abs), ...out.map(Math.abs));
  const bar = (a: number, cls: string) => (
    <div className="relative h-3 w-full">
      <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
      <div className={`absolute inset-y-0 rounded-sm ${cls}`} style={{ left: a >= 0 ? "50%" : `${50 + (a / maxAbs) * 50}%`, width: `${(Math.abs(a) / maxAbs) * 50}%` }} />
    </div>
  );
  return (
    <FigureFrame
      id="c7-norm"
      title="RMS normalisation: same direction, fixed size"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Each number is divided by the root mean square of the whole vector, so the result always has an RMS of about 1 (times the learned gain) whatever the input's size. Scaling the input by ten changes nothing in the output, while moving one entry changes the whole picture. The tiny constant 0.00001 sits inside the root so a vector of zeros does not divide by zero. The gain here is one shared number to keep the figure small; a real model has one gain per entry."
    >
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
        <div className="space-y-1">
          {v.map((a, i) => (
            <Slider key={i} label={`x${i + 1}`} value={a} min={-10} max={10} step={0.1} digits={1} labelWidth="w-7" onChange={(n) => setV((cur) => cur.map((c, j) => (j === i ? n : c)))} />
          ))}
          <Slider label="gain" value={gain} min={0.2} max={3} step={0.1} digits={1} labelWidth="w-7" onChange={setGain} />
        </div>
        <div className="space-y-1.5 text-[12px]">
          <div className="grid grid-cols-[56px_minmax(0,1fr)_56px] items-center gap-2 text-ink-soft">
            <span />
            <span>before → after</span>
            <span className="text-right">after</span>
          </div>
          {v.map((a, i) => (
            <div key={i} className="grid grid-cols-[56px_minmax(0,1fr)_56px] items-center gap-2">
              <span className="font-mono text-ink">{fmt(a, 1)}</span>
              <div className="space-y-0.5">
                {bar(a, "bg-ink-faint")}
                {bar(out[i], "bg-info")}
              </div>
              <span className="text-right font-mono text-ink">{fmt(out[i], 2)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Rescale the input">
        <FigButton onClick={() => scale(10)}>Input × 10</FigButton>
        <FigButton onClick={() => scale(0.1)}>Input ÷ 10</FigButton>
        <FigButton
          onClick={() => {
            setV(START);
            setGain(1);
          }}
        >
          Reset
        </FigButton>
      </div>
      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="norm-readout">
        Root mean square of the input: <span className="font-mono">{fmt(rms, 3)}</span>. Root mean square of the output: <span className="font-mono">{fmt(outRms, 3)}</span> (the gain is {fmt(gain, 1)}).
      </p>
    </FigureFrame>
  );
}

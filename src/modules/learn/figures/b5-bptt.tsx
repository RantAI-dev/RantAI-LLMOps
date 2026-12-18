"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { lstmGradient, rnnGradient } from "@/modules/learn/lib/rnn";

const W = 560;
const H = 260;
const PAD = { l: 46, r: 14, t: 12, b: 40 };
const LO = -20;
const HI = 10;
const clampLog = (v: number) => Math.max(LO, Math.min(HI, Math.log10(Math.max(v, 1e-300))));
const sci = (v: number) => (v === 0 ? "0" : v.toExponential(1).replace("e+", "e"));

/** How much of a unit gradient placed on the last state arrives k steps earlier, for a vanilla RNN and an LSTM of the same width. */
export default function B5Bptt() {
  const [rho, setRho] = useState(0.9);
  const [linear, setLinear] = useState(false);
  const [bias, setBias] = useState(3);
  const [steps, setSteps] = useState(80);
  const rnn = useMemo(() => rnnGradient(rho, steps, linear), [rho, steps, linear]);
  const lstm = useMemo(() => lstmGradient(bias, steps), [bias, steps]);
  const sx = (k: number) => PAD.l + (k / steps) * (W - PAD.l - PAD.r);
  const sy = (lg: number) => PAD.t + ((HI - lg) / (HI - LO)) * (H - PAD.t - PAD.b);
  const endY = (v: number) => sy(clampLog(v));
  const line = (norms: number[]) => norms.map((v, k) => `${sx(k).toFixed(1)},${sy(clampLog(v)).toFixed(1)}`).join(" ");
  const guide = (base: number) => Array.from({ length: steps + 1 }, (_, k) => `${sx(k).toFixed(1)},${sy(clampLog(Math.pow(base, k))).toFixed(1)}`).join(" ");
  return (
    <FigureFrame
      id="b5-bptt"
      title="How much gradient reaches k steps back"
      tag="Computed live"
      caption="A gradient of length 1 is placed on the last hidden state of a vanilla RNN and of an LSTM, both 24 units wide and run on the same kind of seeded random inputs, and is carried back exactly through every step. For the RNN each step multiplies by a matrix with the slope of tanh on it, and over many steps the norm moves roughly like ρ to the power k, shown dotted. The LSTM's cell is updated by addition, so along the cell path each step multiplies by the forget gate alone; the dashed line shows what that would leave for the mean forget gate. The solid curve is the full gradient on the hidden state, which also flows through the gates and the other paths, so it can sit above or below the dashed guide. The vertical axis is logarithmic."
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gradient norm against steps back, on a log axis, for the RNN and the LSTM" className="w-full" data-testid="bptt-plot">
        {[-20, -10, 0, 10].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className={v === 0 ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 3"} />
            <text x={PAD.l - 6} y={sy(v) + 3} textAnchor="end" className="fill-ink-soft text-[9px]">
              1e{v}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={f} x={sx(f * steps)} y={H - 22} textAnchor="middle" className="fill-ink-soft text-[9px]">
            {Math.round(f * steps)}
          </text>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" className="fill-ink-soft text-[9px]">
          steps back
        </text>
        <polyline fill="none" strokeWidth="1.2" strokeDasharray="2 3" className="stroke-danger" points={guide(rnn.rhoMeasured)} />
        <polyline fill="none" strokeWidth="1.2" strokeDasharray="6 3" className="stroke-success" points={guide(lstm.meanForget)} />
        <polyline fill="none" strokeWidth="2.2" className="stroke-danger" points={line(rnn.norms)} />
        <polyline fill="none" strokeWidth="2.2" className="stroke-success" points={line(lstm.norms)} />
        <text x={W - PAD.r - 4} y={endY(rnn.norms[steps]) + (endY(rnn.norms[steps]) < endY(lstm.norms[steps]) ? -6 : 12)} textAnchor="end" className="fill-danger text-[10px] font-semibold dark:fill-danger-solid">
          {linear ? "linear RNN" : "tanh RNN"}
        </text>
        <text x={W - PAD.r - 4} y={endY(lstm.norms[steps]) + (endY(lstm.norms[steps]) <= endY(rnn.norms[steps]) ? -6 : 12)} textAnchor="end" className="fill-success text-[10px] font-semibold dark:fill-success-bright">
          LSTM
        </text>
      </svg>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-soft">
        <li className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-danger" />{linear ? "linear RNN" : "tanh RNN"}, dotted: ρ^k</li>
        <li className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-success" />LSTM, dashed: (mean forget gate)^k, a rough guide</li>
      </ul>
      <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 font-mono text-[12px] leading-5 text-ink" aria-live="polite" data-testid="bptt-readout">
        RNN: spectral radius {rnn.rhoMeasured.toFixed(2)}, largest singular value {rnn.sigma.toFixed(2)}, gradient {steps} steps back {sci(rnn.norms[steps])}
        <br />
        LSTM: mean forget gate {lstm.meanForget.toFixed(3)}, gradient {steps} steps back {sci(lstm.norms[steps])}
      </p>
      <div className="mt-3 grid gap-x-8 gap-y-1.5 md:grid-cols-2">
        <Slider label="RNN radius ρ" value={rho} min={0.5} max={2} step={0.05} onChange={setRho} labelWidth="w-28" />
        <Slider label="Forget-gate bias" value={bias} min={-2} max={6} step={0.25} onChange={setBias} labelWidth="w-28" />
        <Slider label="Steps back" value={steps} min={20} max={100} step={5} digits={0} onChange={setSteps} labelWidth="w-28" />
        <div className="flex items-center gap-1.5" role="group" aria-label="RNN activation">
          <span className="w-28 shrink-0 text-[13px] text-ink-soft">RNN activation</span>
          <FigButton pressed={!linear} onClick={() => setLinear(false)}>
            tanh
          </FigButton>
          <FigButton pressed={linear} onClick={() => setLinear(true)}>
            linear
          </FigButton>
        </div>
      </div>
    </FigureFrame>
  );
}

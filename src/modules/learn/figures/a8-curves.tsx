"use client";

import { useMemo, useState } from "react";

import { FigButton } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { DIAGNOSES, RUNS, runCurve, type CurveRun, type Diagnosis } from "@/modules/learn/lib/curves";

const W = 150;
const H = 130;
const PAD = { l: 6, r: 6, t: 8, b: 8 };
const YLO = -2.2;
const YHI = 1.6;

function Mini({ run, selected, onPick, index }: { run: CurveRun; selected: boolean; onPick: () => void; index: number }) {
  const n = run.train.length - 1;
  const sx = (i: number) => PAD.l + (i / n) * (W - PAD.l - PAD.r);
  const lg = (v: number) => Math.max(YLO, Math.min(YHI, Math.log10(Math.max(v, 1e-12))));
  const sy = (v: number) => H - PAD.b - ((lg(v) - YLO) / (YHI - YLO)) * (H - PAD.t - PAD.b);
  const stride = Math.max(1, Math.floor(n / 120));
  const pts = (a: number[]) => {
    const out: string[] = [];
    for (let i = 0; i <= n; i += stride) out.push(`${sx(i).toFixed(1)},${sy(a[i]).toFixed(1)}`);
    return out.join(" ");
  };
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      aria-label={`Run ${index + 1}`}
      className={`rounded-md border p-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${selected ? "border-ink bg-primary-soft" : "border-border bg-background hover:bg-surface-2"}`}
    >
      <p className="px-1 text-[12px] font-semibold text-ink">Run {index + 1}</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-hidden>
        <line x1={PAD.l} x2={W - PAD.r} y1={sy(run.noiseFloor)} y2={sy(run.noiseFloor)} className="stroke-ink-faint" strokeDasharray="2 3" />
        <polyline fill="none" strokeWidth="1.8" className="stroke-warning" points={pts(run.train)} />
        <polyline fill="none" strokeWidth="1.8" strokeDasharray="4 3" className="stroke-purple" points={pts(run.held)} />
      </svg>
    </button>
  );
}

/** Five finished runs of gradient descent on one regression; pick a run and a diagnosis and the figure says whether it agrees. */
export default function A8Curves() {
  const runs = useMemo(() => RUNS.map((r) => runCurve(r.cfg)), []);
  const [pick, setPick] = useState(0);
  const [guess, setGuess] = useState<Diagnosis | null>(null);
  const [solved, setSolved] = useState<Record<number, true>>({});
  const R = RUNS[pick];
  const verdict = guess === null ? null : guess === R.right;
  const choose = (g: Diagnosis) => {
    setGuess(g);
    if (g === R.right) setSolved((s) => ({ ...s, [pick]: true }));
  };
  return (
    <FigureFrame
      id="a8-curves"
      title="Read the loss curve"
      tag="Computed live"
      caption="Five runs of gradient descent on one small regression, each with a single thing changed. The solid orange line is the training loss and the dashed purple one the held-out loss, both on a log axis, and the faint dashed line marks the noise in the targets. Pick a run, pick a diagnosis, and the figure says whether a practitioner would agree and what in the curve gives it away."
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Runs">
        {runs.map((r, i) => (
          <Mini key={i} run={r} index={i} selected={pick === i} onPick={() => { setPick(i); setGuess(null); }} />
        ))}
      </div>
      <div className="mt-3 space-y-2">
        <p className="text-[13px] font-medium text-ink">What is going on in run {pick + 1}?</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Diagnosis">
          {DIAGNOSES.map((d) => (
            <FigButton key={d.id} pressed={guess === d.id} onClick={() => choose(d.id)}>
              {d.label}
            </FigButton>
          ))}
        </div>
        <div className="min-h-12 text-[13px] leading-6" role="status" data-testid="curves-verdict">
          {verdict === true ? (
            <p>
              <span className="font-semibold text-success">Yes. </span>
              {R.why}
            </p>
          ) : null}
          {verdict === false ? (
            <p>
              <span className="font-semibold text-danger">Not that one. </span>
              <span className="text-ink-soft">Look at where each curve ends up compared with where it began and with the dashed noise line, then try again.</span>
            </p>
          ) : null}
        </div>
        <p className="text-[12px] text-ink-soft" data-testid="curves-solved">
          {Object.keys(solved).length} of {RUNS.length} runs diagnosed
        </p>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useMemo, useState } from "react";

import { Check, FigButton, Seg, Select, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { ICL_ORDERINGS, ICL_TEST, iclAccuracy, iclContext, iclPredict, type IclMode } from "@/modules/learn/lib/applied";

const pct = (v: number) => `${(100 * v).toFixed(0)} %`;

function Bar({ label, value, cls, testId }: { label: string; value: number; cls: string; testId?: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px]" data-testid={testId}>
      <span className="w-28 shrink-0 text-ink-soft">{label}</span>
      <span className="h-3 flex-1 rounded-sm bg-surface-2">
        <span className={`block h-3 rounded-sm ${cls}`} style={{ width: `${Math.max(0.5, 100 * value)}%` }} />
      </span>
      <span className="w-12 shrink-0 text-right font-mono text-ink">{value.toFixed(3)}</span>
    </div>
  );
}

/** Examples in the prompt, and what they move: a model of in-context learning (lesson P1). */
export default function P1Icl() {
  const [k, setK] = useState(4);
  const [mode, setMode] = useState<IclMode>("true");
  const [words, setWords] = useState<"sem" | "foo">("sem");
  const [qi, setQi] = useState("2");
  const [cal, setCal] = useState(false);
  const [seed, setSeed] = useState(0);
  const opts = { words, calibrate: cal };
  const ctx = useMemo(() => iclContext(k, mode, seed), [k, mode, seed]);
  const q = ICL_TEST[Number(qi)];
  const pr = iclPredict(ctx, q.text, opts);
  const acc = iclAccuracy(ctx, opts);
  const accs = useMemo(() => Array.from({ length: ICL_ORDERINGS }, (_, j) => iclAccuracy(iclContext(k, mode, j), { words, calibrate: cal }).acc), [k, mode, words, cal]);
  const lo = Math.min(...accs);
  const hi = Math.max(...accs);
  const counts = new Map<string, number>();
  accs.forEach((v) => counts.set(v.toFixed(4), (counts.get(v.toFixed(4)) ?? 0) + 1));
  const mine = accs[seed].toFixed(4);
  const w1 = words === "foo" ? "foo" : "positive";
  const w2 = words === "foo" ? "bar" : "negative";
  const hyp: [string, number, string][] = [
    ["as named (M₁)", pr.post[0], "bg-success"],
    ["reversed (M₂)", pr.post[1], "bg-danger"],
    ["noise (M₀)", pr.post[2], "bg-ink-soft"],
  ];
  return (
    <FigureFrame
      id="p1-icl"
      title="Examples in the prompt, and what they move"
      tag="Computed live"
      caption="A **model of in-context learning**, not a language model: it already holds a belief about each review (a twelve-word lexicon stands in for pretraining), the demonstrations are evidence about *which task* is meant — exact Bayes over three hypotheses — and the majority-label and recency biases measured in GPT-3 are added on top. Shuffle the order and watch the accuracy move; switch on calibration and watch it stop moving."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="examples" value={k} min={0} max={8} step={1} digits={0} onChange={setK} labelWidth="w-28" />
          <Seg label="labels" value={mode} onChange={setMode} options={[{ id: "true", label: "true" }, { id: "flip", label: "flipped" }, { id: "random", label: "random" }]} labelWidth="w-28" />
          <Seg label="label words" value={words} onChange={setWords} options={[{ id: "sem", label: "positive / negative" }, { id: "foo", label: "foo / bar" }]} labelWidth="w-28" />
          <Select label="test review" value={qi} onChange={setQi} options={ICL_TEST.map((x, i) => ({ id: String(i), label: x.text }))} labelWidth="w-28" />
          <Check label="contextual calibration" checked={cal} onChange={setCal} />
          <div>
            <FigButton onClick={() => setSeed((s) => (s + 1) % ICL_ORDERINGS)}>Shuffle the order</FigButton>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-ink">the prompt, as the model reads it</p>
            <div className="space-y-1.5 rounded-md border border-border bg-surface-2 p-3 text-[12px]" data-testid="p1-prompt">
              <p className="text-ink-soft">{`Classify each review as ${w1} or ${w2}.`}</p>
              {ctx.length === 0 ? <p className="text-ink-soft">no examples: this is zero-shot</p> : null}
              {ctx.map((ex, i) => (
                <div key={i} className="flex items-start justify-between gap-3">
                  <span className="text-ink">{`“${ex.text}”`}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-background ${ex.w === ex.truth ? "bg-success" : "bg-danger"}`}>{ex.w === 1 ? w1 : w2}</span>
                </div>
              ))}
              <div className="flex items-start justify-between gap-3 border-t border-border pt-1.5">
                <span className="font-semibold text-primary">{`“${q.text}”`}</span>
                <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10.5px] font-semibold text-background">?</span>
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-ink">next-token probability for this review</p>
            <Bar label={w1} value={pr.p} cls="bg-primary" testId="p1-p-first" />
            <Bar label={w2} value={1 - pr.p} cls="bg-info" />
            <p className="pt-2 text-[11px] font-semibold text-ink">which task the examples point to</p>
            {hyp.map(([nm, v, cls]) => (
              <Bar key={nm} label={nm} value={v} cls={cls} />
            ))}
            <dl className="space-y-1 pt-2 text-[12px]" data-testid="p1-readout">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">bias from label counts and recency</dt>
                <dd className="font-mono font-semibold text-ink">{`${pr.bias >= 0 ? "+" : ""}${pr.bias.toFixed(2)}${cal ? " (removed)" : ""}`}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-soft">accuracy on the 12 test reviews</dt>
                <dd className="font-mono font-bold text-primary" data-testid="p1-acc">{pct(acc.acc)}</dd>
              </div>
              {mode === "flip" ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-soft">answers that follow the flipped labels</dt>
                  <dd className="font-mono font-semibold text-ink">{pct(acc.flipAcc)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-semibold text-ink" data-testid="p1-strip-head">{`accuracy under ${ICL_ORDERINGS} orderings of the same ${k} example${k === 1 ? "" : "s"}: ${(100 * lo).toFixed(0)}–${(100 * hi).toFixed(0)} %`}</p>
          <svg viewBox="0 0 720 80" role="img" aria-label="Histogram of the accuracy over 24 orderings of the same examples" className="w-full">
            <line x1={10} x2={710} y1={60} y2={60} className="stroke-border" />
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <text key={v} x={30 + v * 660} y={74} textAnchor="middle" className="fill-ink-soft font-mono text-[9.5px]">{`${100 * v} %`}</text>
            ))}
            {[...counts].sort((a, b) => Number(a[0]) - Number(b[0])).map(([key, cnt]) => {
              const h = 6 + cnt;
              const x = 30 + Number(key) * 660;
              return (
                <g key={key}>
                  <rect x={x - 6} y={59 - h} width={12} height={h} rx={2} className={key === mine ? "fill-primary" : "fill-info"} opacity={key === mine ? 1 : 0.6} />
                  <text x={x} y={59 - h - 3} textAnchor="middle" className={`font-mono text-[9.5px] ${key === mine ? "fill-primary" : "fill-ink-soft"}`}>{`×${cnt}`}</text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </FigureFrame>
  );
}

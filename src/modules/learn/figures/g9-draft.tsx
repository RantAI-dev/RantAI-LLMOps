"use client";

import { useRef, useState } from "react";

import { Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { DRAFT, acceptedPrefix } from "@/modules/learn/lib/catalog";

const DURATION = 12;
const NL = DRAFT.targetLayers;
const SH = 200;
const TOP = 30;
const ease = (x: number) => x * x * (3 - 2 * x);

/** A drafter reads the target's hidden states and drafts a block in one pass; the target verifies it in one pass (lesson G9). */
export default function G9Draft() {
  const [k, setK] = useState(7);
  const [acc, setAcc] = useState(0.9);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const accepted = acceptedPrefix(k, acc);
  const committed = accepted + 1;
  const phase = ease(tl.t / DURATION);
  const lh = SH / NL;
  const bot = TOP + SH;
  const shown = (i: number) => phase > 0.25 + i * 0.02;
  const verifying = phase > 0.55;
  return (
    <FigureFrame
      id="g9-draft"
      title="A drafter that reads the target's mind"
      tag="Computed live"
      caption="DSpark's five layers tap the target's hidden states after its layers 1, 9, 17, 25 and 33, and draft a block of up to seven tokens in **one parallel pass**. The target then verifies the whole block in one pass of its own and keeps the matching prefix. Everything after the first mismatch is thrown away — and the answer is byte for byte what plain decoding would have produced."
    >
      <div ref={root} className="space-y-3">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="block length" value={k} min={2} max={7} step={1} digits={0} onChange={setK} labelWidth="w-28" />
          <Slider label="acceptance rate" value={acc} min={0.3} max={1} step={0.02} digits={2} onChange={setAcc} labelWidth="w-28" />
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <svg viewBox={`0 0 320 ${SH + TOP + 20}`} role="img" aria-label="The target's 36 layers, five of them tapped by a five-layer drafter" className="w-full">
            <text x={36} y={14} className="fill-ink text-[11px] font-bold">
              Qwen3 4B — the target
            </text>
            <text x={190} y={14} className="fill-purple text-[11px] font-bold">
              DSpark — five layers
            </text>
            {Array.from({ length: NL }, (_, i) => {
              const tap = DRAFT.taps.includes(i + 1);
              const y = bot - (i + 1) * lh;
              return (
                <g key={i}>
                  <rect x={36} y={y} width={100} height={Math.max(1.6, lh - 1.6)} rx={2} className={`${tap ? "fill-primary" : "fill-surface-2"} stroke-border`} />
                  {tap ? (
                    <>
                      <text x={30} y={y + lh / 2 + 3} textAnchor="end" className="fill-primary font-mono text-[9px]">{`L${i + 1}`}</text>
                      <line x1={136} x2={190} y1={y + lh / 2} y2={y + lh / 2} className="stroke-primary" strokeDasharray="3 2" strokeWidth={1.4} />
                    </>
                  ) : null}
                </g>
              );
            })}
            {DRAFT.taps.map((t, i) => {
              const y = bot - t * lh - lh / 2;
              const hh = Math.max(10, lh * 1.6);
              return (
                <g key={t}>
                  <rect x={190} y={y} width={90} height={hh} rx={3} className="fill-purple" />
                  <text x={235} y={y + hh / 2 + 3} textAnchor="middle" className="fill-background text-[9px] font-semibold">{`d${i + 1}`}</text>
                </g>
              );
            })}
          </svg>
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-[12.5px] font-bold text-ink">one parallel pass drafts the block</p>
              <ul className="flex gap-1.5" data-testid="draft-chips">
                {Array.from({ length: k }, (_, i) => (
                  <li key={i} className={`flex h-7 min-w-0 flex-1 items-center justify-center rounded border border-border bg-surface-2 font-mono text-[11px] text-ink transition-opacity ${shown(i) ? "opacity-100" : "opacity-15"}`}>
                    t+{i + 1}
                  </li>
                ))}
              </ul>
            </div>
            {verifying ? (
              <div>
                <p className="mb-1.5 text-[12.5px] font-bold text-ink">one pass of the target verifies all of them</p>
                <ul className="flex gap-1.5" data-testid="verify-chips">
                  {Array.from({ length: k }, (_, i) => {
                    const ok = i < accepted;
                    const bad = i === accepted;
                    return (
                      <li key={i} className={`flex h-7 min-w-0 flex-1 items-center justify-center rounded border text-[11px] ${ok ? "border-success bg-success/15 text-success" : bad ? "border-danger bg-danger/15 text-danger" : "border-border bg-surface-2 text-ink-soft"}`}>
                        {ok ? "kept" : bad ? "wrong" : "thrown"}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 text-[13px] text-ink" data-testid="draft-committed">
                  {`${committed} token${committed === 1 ? "" : "s"} committed for one pass over the target's weights`}
                </p>
                <div className="mt-1.5 h-3.5 overflow-hidden rounded bg-border">
                  <div className="h-full rounded bg-primary" style={{ width: `${(100 * committed) / (k + 1)}%` }} />
                </div>
                <p className="mt-1 font-mono text-[11px] text-ink-soft">
                  {committed} of a possible {k + 1}
                </p>
                <p className="mt-2 text-[11.5px] leading-5 text-ink-soft">
                  Without a drafter every token is one pass — so this block is a {fmt(committed, 0)}× saving on the target&apos;s weight reads, less whatever the drafter itself cost.
                </p>
              </div>
            ) : (
              <p className="text-[12px] text-ink-soft">…then the target checks them.</p>
            )}
          </div>
        </div>
        <p className="text-[11px] leading-5 text-ink-soft">A rank-256 Markov head chains the drafted block together, and a confidence head predicts which of its tokens will survive verification. The draw of which tokens are accepted is seeded, so a setting always shows the same block.</p>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

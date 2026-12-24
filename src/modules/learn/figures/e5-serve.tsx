"use client";

import { useRef, useState } from "react";

import { Check, Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { SERVE_COST, serveGain, serveTotal } from "@/modules/learn/lib/serving";

const DURATION = 10;
const W = 760;
const X0 = 80;
const ROW = 24;
const ease = (x: number) => 1 - (1 - x) ** 3;

/** Several conversations on one set of weights: a timeline drawn from stated per-token costs (lesson E5). */
export default function E5Serve() {
  const [users, setUsers] = useState(5);
  const [batch, setBatch] = useState(true);
  const [share, setShare] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const { weights, prefix, own, ownShare, steps } = SERVE_COST;
  const stepCost = weights + own * users * ownShare;
  const total = serveTotal(users, batch, share);
  const span = W - X0 - 10;
  const scale = span / total;
  const upto = ease(Math.min(1, tl.t / DURATION / 0.84));
  const gain = serveGain(users, batch, share);
  const rects: { key: string; x: number; w: number; cls: string; y: number }[] = [];
  for (let u = 0; u < users; u++) {
    const y = 6 + u * ROW;
    if (batch) {
      const start = share ? 0 : prefix * u;
      if ((!share || u === 0) && upto > 0) rects.push({ key: `p${u}`, x: X0 + start * scale, w: Math.max(2, prefix * scale * Math.min(1, upto * 3)), cls: "fill-info", y });
      const base = share ? prefix : prefix * users;
      for (let k = 0; k < steps; k++) {
        const sx = base + k * stepCost;
        if (upto < sx / total) break;
        rects.push({ key: `s${u}-${k}`, x: X0 + sx * scale, w: Math.max(2, stepCost * scale * 0.86), cls: "fill-warning", y });
      }
    } else {
      const per = prefix + steps * (weights + own * ownShare);
      const start = per * u;
      if (upto > start / total) rects.push({ key: `p${u}`, x: X0 + start * scale, w: Math.max(2, prefix * scale), cls: "fill-info", y });
      for (let k = 0; k < steps; k++) {
        const sx = start + prefix + k * (weights + own * ownShare);
        if (upto < sx / total) break;
        rects.push({ key: `s${u}-${k}`, x: X0 + sx * scale, w: Math.max(2, (weights + own * ownShare) * scale * 0.86), cls: "fill-warning", y });
      }
    }
  }
  return (
    <FigureFrame
      id="e5-serve"
      title="Eight people, one pass over the weights"
      tag="Schematic"
      caption="Decoding one token means reading every weight out of memory. Reading them once for eight conversations instead of eight times is the whole of batched serving — and sharing the cache of a common prefix means the prompt is only processed once. *The timeline is drawn to stated per-token costs, not measured ones.*"
    >
      <div ref={root} className="space-y-3">
        <div className="grid items-center gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_auto_auto]">
          <Slider label="conversations" value={users} min={1} max={8} step={1} digits={0} onChange={setUsers} labelWidth="w-28" />
          <Check label="one batched pass" checked={batch} onChange={setBatch} />
          <Check label="share the system prompt" checked={share} onChange={setShare} />
        </div>
        <p className="text-[12px] font-semibold text-ink">{batch ? "one scheduler, one pass per step" : "each conversation served on its own"}</p>
        <svg viewBox={`0 0 ${W} ${users * ROW + 10}`} role="img" aria-label="A timeline of reading the prompt and decoding for each conversation" className="w-full">
          {Array.from({ length: users }, (_, u) => (
            <text key={u} x={X0 - 8} y={6 + u * ROW + ROW / 2 + 1} textAnchor="end" className="fill-ink-soft text-[11px]">
              chat {u + 1}
            </text>
          ))}
          {rects.map((r) => (
            <rect key={r.key} x={r.x} y={r.y + 2} width={r.w} height={ROW - 7} rx={3} className={r.cls} />
          ))}
        </svg>
        <p className="text-[11px] text-ink-soft">blue: reading the prompt · amber: one decoded token for everyone in the batch</p>
        <p className={`text-[13px] ${batch ? "text-success" : "text-ink-soft"}`} aria-live="polite" data-testid="serve-readout">
          {batch ? `${fmt(gain, 2)}× the work done in the same time, against serving them one at a time` : "every conversation reads the whole model for every token it produces"}
        </p>
        <p className="text-[11px] leading-5 text-ink-soft">Stated costs, in units of one read of the weights: reading the whole prompt 2.4, one conversation&apos;s own cache read for a step 0.6 × 0.18, six decoded tokens each. They are not measurements.</p>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

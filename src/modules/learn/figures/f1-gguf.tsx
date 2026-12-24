"use client";

import { useRef } from "react";

import { Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const DURATION = 8;
const PARTS = [
  { name: "header", size: 1, note: "magic, version, how many tensors, how many settings", fill: "fill-info", text: "text-info" },
  { name: "metadata", size: 4, note: "architecture, layer count, widths, the tokenizer, the chat template", fill: "fill-purple", text: "text-purple" },
  { name: "tensor table", size: 3, note: "one row per tensor: name, shape, type, and its offset into the data", fill: "fill-success", text: "text-success" },
  { name: "tensor data", size: 92, note: "the weights themselves, aligned, in the order the table says", fill: "fill-warning", text: "text-warning" },
] as const;
const BLURB =
  "Because the table carries an offset per tensor, a reader can describe every tensor — name, shape, type, size — after reading only the first few hundred kilobytes. That is how a tool can describe a 20 GB file in under a second.";
const W = 760;
const BAR = 40;
const TOTAL = PARTS.reduce((a, p) => a + p.size, 0);
/** x and width of each part's block in the bar (the narrow ones are given a minimum). */
const LAYOUT = PARTS.reduce<{ x: number; w: number }[]>((acc, p) => {
  const w = Math.max(14, (p.size / TOTAL) * (W - 4));
  return [...acc, { x: (acc.length ? acc[acc.length - 1].x + acc[acc.length - 1].w : 0) + 2, w }];
}, []);

/** The four parts of a GGUF file, in order, one described at a time (lesson F1). */
export default function F1Gguf() {
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, 0);
  const lit = Math.min(PARTS.length - 1, Math.floor((tl.t / DURATION) * PARTS.length));
  const p = PARTS[lit];
  return (
    <FigureFrame
      id="f1-gguf"
      title="What a model file is made of"
      tag="Schematic"
      caption="A GGUF is four things in a row: a short header, a block of key-value settings, a table saying where every tensor lives, and then the weights. Nothing is compressed and nothing is encrypted, which is why a tool can open a 20 GB file and describe it without loading any of it."
    >
      <div ref={root} className="space-y-3">
        <p className="text-[12px] text-ink-soft">one file, read from the start (the widths are only roughly to scale)</p>
        <svg viewBox={`0 0 ${W} ${BAR + 6}`} role="img" aria-label="A model file as four parts in a row" className="w-full">
          {PARTS.map((part, i) => {
            const { x, w } = LAYOUT[i];
            return (
              <g key={part.name}>
                <rect x={x} y={2} width={w - 2} height={BAR} rx={4} className={part.fill} opacity={i === lit ? 1 : 0.3} />
                {w > 80 ? (
                  <text x={x + w / 2} y={2 + BAR / 2 + 4} textAnchor="middle" className={`${i === lit ? "fill-background" : "fill-ink"} text-[12px] font-semibold`}>
                    {part.name}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]" aria-label="The four parts">
          {PARTS.map((part, i) => (
            <li key={part.name} className={i === lit ? "font-semibold text-ink" : "text-ink-soft"}>
              <span className={`mr-1.5 inline-block size-2.5 rounded-sm ${part.fill.replace("fill-", "bg-")} ${i === lit ? "" : "opacity-50"}`} />
              {part.name}
            </li>
          ))}
        </ul>
        <div aria-live="polite" data-testid="gguf-part">
          <p className={`text-[14px] font-bold ${p.text}`}>{p.name}</p>
          <p className="mt-0.5 text-[13px] text-ink">{p.note}</p>
        </div>
        <p className="text-[12px] leading-5 text-ink-soft">{BLURB}</p>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}

"use client";

import { useState } from "react";

import { FigButton } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const WORDS = ["the", "chest", "was", "locked", "so", "she", "fetched", "the", "key", "and", "opened", "it"];
const W = 640;
const X0 = 30;
const STEP = (W - 2 * X0) / (WORDS.length - 1);
const x = (i: number) => X0 + i * STEP;

/** A recurrent network passes the past through one fixed-size state; attention lets the latest word look at any earlier one directly. */
export default function C1Bottleneck() {
  const [focus, setFocus] = useState(1);
  const last = WORDS.length - 1;
  return (
    <FigureFrame
      id="c1-bottleneck"
      title="One squeezed state, or a direct look back"
      tag="Schematic"
      bodyClassName="leading-5"
      caption="The top row is a recurrent network: whatever the last word needs from the past has to survive being rewritten into one state of fixed width, step after step. The bottom row is attention: the latest word forms a direct link to every earlier word and can weight them differently. The thickness of each link is drawn by hand for illustration; nothing here is computed."
    >
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which earlier word the last word needs">
        <span className="text-[13px] text-ink-soft">The last word “it” needs</span>
        {[1, 8].map((i) => (
          <FigButton key={i} pressed={focus === i} onClick={() => setFocus(i)}>
            {WORDS[i]} (word {i + 1})
          </FigButton>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} 330`} className="mt-3 w-full" role="img" aria-label="A recurrent chain of states above, and attention links from the last word to every earlier word below">
        <text x={X0 - 10} y={16} className="fill-ink text-[12px] font-semibold">
          Recurrent: the past is one box that gets rewritten at each step
        </text>
        {WORDS.map((w, i) => (
          <g key={`r${i}`}>
            <rect x={x(i) - 17} y={40} width={34} height={30} rx={6} className="fill-surface-2 stroke-border" />
            <text x={x(i)} y={59} textAnchor="middle" className="fill-ink-soft text-[10px]">
              h{i + 1}
            </text>
            {i < last ? <path d={`M${x(i) + 17} 55 L${x(i + 1) - 19} 55`} className="stroke-ink-soft" strokeWidth={1.4} markerEnd="url(#c1arrow)" /> : null}
            <text x={x(i)} y={90} textAnchor="middle" className="fill-ink text-[11px]">
              {w}
            </text>
            <path d={`M${x(i)} 82 L${x(i)} 72`} className="stroke-ink-faint" strokeWidth={1} />
          </g>
        ))}
        <text x={x(focus)} y={112} textAnchor="middle" className="fill-warning text-[10px] font-semibold dark:fill-warning-solid">
          needed later
        </text>
        <text x={W / 2} y={134} textAnchor="middle" className="fill-ink-soft text-[11px]">
          every box has the same width, however long the text so far: the word “{WORDS[focus]}” must still fit in it {last - focus} steps later
        </text>

        <line x1={X0 - 10} x2={W - X0 + 10} y1={160} y2={160} className="stroke-border" />
        <text x={X0 - 10} y={184} className="fill-ink text-[12px] font-semibold">
          Attention: the latest word looks straight at the ones it needs
        </text>
        {WORDS.map((w, i) => {
          const needed = i === focus;
          const sx = x(i);
          const sy = 290;
          const ex = x(last);
          const strength = needed ? 4.5 : 0.8;
          const bend = 30 + (last - i) * 8;
          return i < last ? (
            <path
              key={`a${i}`}
              d={`M${ex} ${sy - 18} Q${(sx + ex) / 2} ${sy - 18 - bend} ${sx} ${sy - 18}`}
              fill="none"
              strokeWidth={strength}
              className={needed ? "stroke-warning dark:stroke-warning-solid" : "stroke-ink-faint"}
              strokeOpacity={needed ? 1 : 0.7}
              strokeLinecap="round"
            />
          ) : null;
        })}
        {WORDS.map((w, i) => (
          <text key={`aw${i}`} x={x(i)} y={310} textAnchor="middle" className={i === focus ? "fill-ink text-[11px] font-semibold" : i === last ? "fill-ink text-[11px] font-semibold" : "fill-ink text-[11px]"}>
            {w}
          </text>
        ))}
        <defs>
          <marker id="c1arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 L8 4 L0 8 z" className="fill-ink-soft" />
          </marker>
        </defs>
      </svg>
    </FigureFrame>
  );
}

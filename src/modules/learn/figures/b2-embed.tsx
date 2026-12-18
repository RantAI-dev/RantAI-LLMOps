"use client";

import { useState } from "react";

import data from "@/modules/learn/figures/embeddings.json";
import { FigButton, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const W = 560;
const H = 360;
const PAD = 26;
type Shape = "circle" | "square" | "triangle" | "diamond" | "down" | "plus";
// Each group has its own shape as well as its own colour, so the groups can be told apart without relying on hue.
const GROUPS: { id: string; label: string; cls: string; shape: Shape }[] = [
  { id: "name", label: "names", cls: "fill-info", shape: "circle" },
  { id: "verb", label: "verb forms", cls: "fill-warning", shape: "square" },
  { id: "object", label: "objects", cls: "fill-success", shape: "triangle" },
  { id: "adjective", label: "adjectives", cls: "fill-purple", shape: "diamond" },
  { id: "country", label: "countries", cls: "fill-danger", shape: "down" },
  { id: "capital", label: "capitals", cls: "fill-primary", shape: "plus" },
  { id: "other", label: "everything else", cls: "fill-ink-soft", shape: "circle" },
];

function Mark({ shape, x, y, cls }: { shape: Shape; x: number; y: number; cls: string }) {
  const r = 4.5;
  switch (shape) {
    case "square":
      return <rect x={x - r + 0.5} y={y - r + 0.5} width={2 * r - 1} height={2 * r - 1} className={cls} />;
    case "triangle":
      return <polygon points={`${x},${y - r - 0.5} ${x + r + 1},${y + r - 1} ${x - r - 1},${y + r - 1}`} className={cls} />;
    case "down":
      return <polygon points={`${x},${y + r + 0.5} ${x + r + 1},${y - r + 1} ${x - r - 1},${y - r + 1}`} className={cls} />;
    case "diamond":
      return <polygon points={`${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}`} className={cls} />;
    case "plus":
      return (
        <g className={cls}>
          <rect x={x - r - 0.5} y={y - 1.5} width={2 * r + 1} height={3} />
          <rect x={x - 1.5} y={y - r - 0.5} width={3} height={2 * r + 1} />
        </g>
      );
    default:
      return <circle cx={x} cy={y} r={r - 0.5} className={cls} />;
  }
}
const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));

/** Mean cosine similarity inside the groups against between different groups, over the precomputed vectors. */
function similarity() {
  let within = 0;
  let nw = 0;
  let between = 0;
  let nb = 0;
  const idx = data.words.map((_, i) => i).filter((i) => ["name", "verb", "object"].includes(data.groups[i]));
  for (const i of idx)
    for (const j of idx) {
      if (j <= i) continue;
      const c = cosine(data.vectors[i], data.vectors[j]);
      if (data.groups[i] === data.groups[j]) {
        within += c;
        nw++;
      } else {
        between += c;
        nb++;
      }
    }
  return { within: within / nw, between: between / nb };
}
const SIM = similarity();

/** Where each word of the course's toy corpus sits, before and after learning from which words keep company. */
export default function B2Embed() {
  const [trained, setTrained] = useState(true);
  const xy = trained ? data.xyTrained : data.xyRandom;
  const sx = (v: number) => PAD + ((v + 1) / 2) * (W - 2 * PAD);
  const sy = (v: number) => H - PAD - ((v + 1) / 2) * (H - 2 * PAD);
  const grp = (g: string) => GROUPS.find((x) => x.id === g)!;
  return (
    <FigureFrame
      id="b2-embed"
      title="Meaning, learned from company alone"
      tag="Precomputed"
      caption={`Each point is one word of the course's toy corpus, drawn from a vector of ${data.meta.dim} numbers flattened to the two directions of greatest spread. The vectors were trained ahead of time by scripts/learn/precompute-embeddings.mts, using one rule only: words that appear in similar company should point the same way. "Random start" shows the same words before any training.`}
    >
      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Which vectors to show">
        <FigButton pressed={!trained} onClick={() => setTrained(false)}>
          Random start
        </FigButton>
        <FigButton pressed={trained} onClick={() => setTrained(true)}>
          After training
        </FigButton>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Words placed in the plane by their vectors" className="w-full rounded-md border border-hairline bg-background" data-testid="embed-plot" data-state={trained ? "trained" : "random"}>
        {data.words.map((w, i) => (
          <g key={w}>
            <Mark shape={grp(data.groups[i]).shape} x={sx(xy[i][0])} y={sy(xy[i][1])} cls={grp(data.groups[i]).cls} />
            <text x={sx(xy[i][0]) + (sx(xy[i][0]) > W - 70 ? -6 : 6)} y={sy(xy[i][1]) + 3} textAnchor={sx(xy[i][0]) > W - 70 ? "end" : "start"} className="fill-ink-soft text-[9px]">
              {w}
            </text>
          </g>
        ))}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-soft">
        {GROUPS.map((g) => (
          <li key={g.id} className="flex items-center gap-1.5">
            <svg width="10" height="10" aria-hidden>
              <Mark shape={g.shape} x={5} y={5} cls={g.cls} />
            </svg>
            {g.label}
          </li>
        ))}
      </ul>
      <p className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-[12px] leading-5 text-ink" aria-live="polite" data-testid="embed-readout">
        {trained
          ? `After training, two names, two verb forms or two objects have a cosine similarity of ${fmt(SIM.within)} on average, against ${fmt(SIM.between)} for words from different groups.`
          : "At the start the vectors are small random numbers, so nothing is near anything for a reason, and the groups are mixed together."}
      </p>
    </FigureFrame>
  );
}

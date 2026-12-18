"use client";

import { useMemo, useState } from "react";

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
  const [active, setActive] = useState<number | null>(null);
  // Labels are placed one at a time, taking the words in turn from each group so every group gets some, and a label is
  // skipped when it would overlap one that is already there or any marker. Hovering a point shows its own word in full.
  const labelled = useMemo(() => {
    const order: number[] = [];
    const byGroup = GROUPS.map((g) => data.words.map((_, i) => i).filter((i) => data.groups[i] === g.id));
    for (let r = 0; order.length < data.words.length; r++) for (const list of byGroup) if (r < list.length) order.push(list[r]);
    const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const shown = new Map<number, { x: number; anchor: "start" | "end" }>();
    for (const i of order) {
      const px = sx(xy[i][0]);
      const py = sy(xy[i][1]);
      const w = data.words[i].length * 5.4;
      const flip = px > W - 70;
      const x0 = flip ? px - 6 - w : px + 6;
      const box = { x0, x1: x0 + w, y0: py - 8, y1: py + 3 };
      if (boxes.some((b) => box.x0 < b.x1 + 2 && box.x1 > b.x0 - 2 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      // nor may a label sit on top of any marker (its own marker is clear by construction)
      const onMarker = data.words.some((_, j) => {
        if (j === i) return false;
        const mx = sx(xy[j][0]);
        const my = sy(xy[j][1]);
        return box.x0 < mx + 6 && box.x1 > mx - 6 && box.y0 < my + 6 && box.y1 > my - 6;
      });
      if (onMarker) continue;
      boxes.push(box);
      shown.set(i, { x: flip ? px - 6 : px + 6, anchor: flip ? "end" : "start" });
    }
    return shown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trained]);
  return (
    <FigureFrame
      id="b2-embed"
      title="Meaning, learned from company alone"
      tag="Precomputed"
      caption={`Each point is one word of the course's toy corpus, drawn from a vector of ${data.meta.dim} numbers flattened to the two directions of greatest spread. The vectors were trained ahead of time on the course's toy corpus, using one rule only: words that appear in similar company should point the same way. "Random start" shows the same words before any training. Labels that would cover another label or a marker are left out, so in a tight cluster hover over a point to read its word (${labelled.size} of ${data.words.length} are labelled at once).`}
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
          <g key={w} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive((a) => (a === i ? null : a))}>
            <title>{`${w} (${grp(data.groups[i]).label})`}</title>
            <Mark shape={grp(data.groups[i]).shape} x={sx(xy[i][0])} y={sy(xy[i][1])} cls={grp(data.groups[i]).cls} />
            <circle cx={sx(xy[i][0])} cy={sy(xy[i][1])} r="7" fill="transparent" />
            {labelled.has(i) ? (
              <text x={labelled.get(i)!.x} y={sy(xy[i][1]) + 3} textAnchor={labelled.get(i)!.anchor} className="pointer-events-none fill-ink-soft text-[9px]">
                {w}
              </text>
            ) : null}
          </g>
        ))}
        {active !== null ? (
          <text
            x={Math.min(Math.max(sx(xy[active][0]), 30), W - 30)}
            y={sy(xy[active][1]) - 9}
            textAnchor="middle"
            className="pointer-events-none fill-ink text-[11px] font-semibold"
            stroke="var(--background)"
            strokeWidth="3"
            paintOrder="stroke"
          >
            {data.words[active]}
          </text>
        ) : null}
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

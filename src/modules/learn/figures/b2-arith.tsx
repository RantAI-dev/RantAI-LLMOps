"use client";

import { useState } from "react";

import data from "@/modules/learn/figures/embeddings.json";
import { FigButton, Select } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";

const WORDS = data.words.map((w) => ({ id: w, label: w }));
const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
const vec = (w: string) => data.vectors[data.words.indexOf(w)];

const PRESETS: { label: string; a: string; b: string; c: string; expect: string }[] = [
  { label: "capital of Chile", a: "oslo", b: "norway", c: "chile", expect: "santiago" },
  { label: "capital of Peru", a: "tokyo", b: "japan", c: "peru", expect: "lima" },
  { label: "capital of Egypt", a: "nairobi", b: "kenya", c: "egypt", expect: "cairo" },
];

/** a − b + c, and the words nearest to where that lands, over the precomputed vectors. */
export default function B2Arith() {
  const [a, setA] = useState("oslo");
  const [b, setB] = useState("norway");
  const [c, setC] = useState("chile");
  const target = vec(a).map((x, d) => x - vec(b)[d] + vec(c)[d]);
  const near = data.words
    .map((w, i) => ({ w, cos: cosine(target, data.vectors[i]) }))
    .filter((x) => ![a, b, c].includes(x.w))
    .sort((p, q) => q.cos - p.cos)
    .slice(0, 3);
  const preset = PRESETS.find((p) => p.a === a && p.b === b && p.c === c);
  return (
    <FigureFrame
      id="b2-arith"
      title="Arithmetic on meaning"
      tag="Precomputed"
      caption="If direction carries meaning, differences between vectors should carry it too. Subtract one word, add another, and look at the words nearest to where you land (the three words you chose are left out). It works when the relation is a consistent direction in the data, and even then only approximately. The vectors are the ones trained by scripts/learn/precompute-embeddings.mts."
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <Select label="start" value={a} options={WORDS} onChange={setA} labelWidth="w-10" />
        <Select label="minus" value={b} options={WORDS} onChange={setB} labelWidth="w-10" />
        <Select label="plus" value={c} options={WORDS} onChange={setC} labelWidth="w-10" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Examples">
        <span className="text-[12px] text-ink-soft">Try</span>
        {PRESETS.map((p) => (
          <FigButton
            key={p.label}
            pressed={preset === p}
            onClick={() => {
              setA(p.a);
              setB(p.b);
              setC(p.c);
            }}
          >
            {p.label}
          </FigButton>
        ))}
      </div>
      <div className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] leading-6 text-ink" aria-live="polite" data-testid="arith-result">
        <p>
          <span className="font-mono">
            {a} − {b} + {c}
          </span>{" "}
          lands nearest to:{" "}
          {near.map((x, i) => (
            <span key={x.w}>
              {i ? ", " : ""}
              <span className={i === 0 ? "font-semibold" : ""}>{x.w}</span> <span className="font-mono text-[12px] text-ink-soft">({x.cos.toFixed(2)})</span>
            </span>
          ))}
        </p>
        {preset ? (
          <p className={near[0].w === preset.expect ? "text-success" : "text-warning"} data-testid="arith-verdict">
            {near[0].w === preset.expect ? `That is the answer the relation predicts: ${preset.expect}.` : `The relation predicts ${preset.expect}, but the nearest word is ${near[0].w}. The country-to-capital direction is only rough in a corpus this small: it tends to land on a capital, though not always the right one.`}
          </p>
        ) : null}
      </div>
    </FigureFrame>
  );
}

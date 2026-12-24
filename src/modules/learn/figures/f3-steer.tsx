"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS, word } from "@/modules/learn/figures/micro/model";
import { microEncode } from "@/modules/learn/lib/corpus";
import { STEER_PROMPT, STEER_SETS, contrastDirection, steerProbs } from "@/modules/learn/lib/interp";

type Dir = "map" | "verb";
const stageName = (s: number) => (s === 2 ? "final" : `block ${s + 1}`);
const rank = (p: ArrayLike<number>) => Array.from(p, (v, i) => [i, v] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([i]) => i);

/** A direction found by subtraction, added to the stream at run time: how the next word moves (lesson F3). */
export default function F3Steer() {
  const [alpha, setAlpha] = useState(0);
  const [stage, setStage] = useState(1);
  const [dir, setDir] = useState<Dir>("map");
  const ids = useMemo(() => microEncode(STEER_PROMPT), []);
  const dirs = useMemo(() => {
    const out: Record<string, Float64Array> = {};
    for (let s = 0; s <= 2; s++)
      for (const d of ["map", "verb"] as const) out[`${d}:${s}`] = contrastDirection(PARAMS, STEER_SETS[d].plus, STEER_SETS[d].minus, s);
    return out;
  }, []);
  const v = dirs[`${dir}:${stage}`];
  const zero = v.every((x) => x === 0);
  const base = useMemo(() => steerProbs(PARAMS, ids, v, stage, 0), [ids, v, stage]);
  const now = useMemo(() => steerProbs(PARAMS, ids, v, stage, alpha), [ids, v, stage, alpha]);
  const rb = rank(base);
  const rn = rank(now);
  const show = [...rb.slice(0, 8)];
  for (const i of rn.slice(0, 4)) if (!show.includes(i)) show.push(i);
  for (let i = 8; show.length < 12 && i < rb.length; i++) if (!show.includes(rb[i])) show.push(rb[i]);
  const maxP = Math.max(0.05, ...show.map((i) => Math.max(base[i], now[i])));
  const verdict =
    alpha === 0 ? "strength 0 — nothing has been added yet" : rn[0] !== rb[0] ? `the answer changed: “${word(rb[0])}” → “${word(rn[0])}”` : `the ranking shifted but “${word(rb[0])}” still leads`;
  return (
    <FigureFrame
      id="f3-steer"
      title="Changing what it says by adding one vector"
      tag="Computed live"
      caption="A direction is found by subtracting the average state on one set of sentences from the average on another. Adding a multiple of it to the residual stream changes the answer — **this is a real intervention on the course's model**, and the same operation can be applied to a real one."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
          <Slider label="strength" value={alpha} min={-2} max={2} step={0.05} onChange={setAlpha} labelWidth="w-16" />
          <Slider label="at layer" value={stage} min={0} max={2} step={1} digits={0} onChange={setStage} labelWidth="w-16" />
          <div className="flex items-center gap-1.5" role="group" aria-label="direction">
            <span className="text-[13px] text-ink-soft">direction</span>
            <FigButton pressed={dir === "map"} onClick={() => setDir("map")}>
              towards “map”
            </FigButton>
            <FigButton pressed={dir === "verb"} onClick={() => setDir("verb")}>
              towards a verb
            </FigButton>
          </div>
        </div>
        <p className="text-[12px] text-ink-soft">
          the vector is added at the input of <span className="font-mono text-ink">{stageName(stage)}</span> (layer slider: 0 = block 1, 1 = block 2, 2 = final) · prompt: <span className="font-mono text-ink">“{STEER_PROMPT} …”</span>
        </p>
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5" data-testid="steer-rows">
          <span />
          <span className="text-[11px] text-ink-soft">untouched</span>
          <span className="text-[11px] font-semibold text-warning">with the vector added</span>
          {show.map((i) => (
            <div key={i} className="contents" data-word={word(i)}>
              <span className="text-right font-mono text-[12px] text-ink">{word(i)}</span>
              <span className="flex items-center gap-2">
                <span className="h-2.5 rounded-sm bg-purple/60" style={{ width: `${Math.max(1, (base[i] / maxP) * 70)}%` }} />
                <span className="font-mono text-[11px] text-ink-soft">{fmt(100 * base[i], 1)}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className={`h-2.5 rounded-sm ${now[i] > base[i] ? "bg-warning" : "bg-info"}`} style={{ width: `${Math.max(1, (now[i] / maxP) * 70)}%` }} />
                <span className="font-mono text-[11px] text-ink">{fmt(100 * now[i], 1)}</span>
              </span>
            </div>
          ))}
        </div>
        <p className={`text-[13px] ${alpha === 0 ? "text-ink-soft" : rn[0] !== rb[0] ? "text-success" : "text-ink"}`} aria-live="polite" data-testid="steer-verdict">
          {verdict}
        </p>
        {zero ? (
          <p className="text-[12px] leading-5 text-ink-soft" data-testid="steer-zero">
            At this layer the last word is “the” in every sentence, so the two sets of states are the same and their difference is zero: there is no direction to add. A direction needs a layer where the states differ.
          </p>
        ) : null}
        <p className="text-[11px] leading-5 text-ink-soft">
          {dir === "map"
            ? "“towards map”: the mean state after “… writes the” and “… paints the” (where map comes next) minus the mean after “… mends the” and “… sells the”."
            : "“towards a verb”: the mean state after a name (a verb comes next) minus the mean after “the” (an object comes next). Pushed hard, the model writes a verb where an object belongs."}{" "}
          Strength is a multiple of the last word&apos;s own state length.
        </p>
      </div>
    </FigureFrame>
  );
}

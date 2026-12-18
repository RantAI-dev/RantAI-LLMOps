"use client";

import { useEffect, useRef, useState } from "react";

import { FigButton, Slider } from "@/modules/learn/figures/controls";
import { paintField } from "@/modules/learn/figures/field";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";

const HALF = 3;
const GAIN = 1.6;

function units(k: number, spread: number, bias: number) {
  return Array.from({ length: k }, (_, i) => {
    const th = 0.4 + (2 * Math.PI * spread * i) / k;
    return { w1: GAIN * Math.cos(th), w2: GAIN * Math.sin(th), b: bias };
  });
}

function Thumb({ field, label }: { field: (x: number, y: number) => number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pal = useThemeColors();
  useEffect(() => {
    paintField(ref.current, field, HALF, pal);
  }, [field, pal]);
  return (
    <div className="flex items-center gap-2">
      <canvas ref={ref} width={40} height={40} className="size-14 rounded border border-hairline" aria-hidden />
      <span className="text-[12px] text-ink-soft">{label}</span>
    </div>
  );
}

/** A hidden layer of k neurons, each cutting the plane once, and an output that adds their verdicts into one region. */
export default function A2Layer() {
  const [k, setK] = useState(4);
  const [spread, setSpread] = useState(1);
  const [bias, setBias] = useState(-1.6);
  const [combined, setCombined] = useState(true);
  const pal = useThemeColors();
  const big = useRef<HTMLCanvasElement>(null);
  const us = units(k, spread, bias);

  useEffect(() => {
    if (!combined) return;
    const list = units(k, spread, bias);
    // The output neuron adds the k hidden outputs with weight -1 and a threshold: positive only where every cut says "negative".
    paintField(big.current, (x, y) => Math.tanh(1.5 * (-list.reduce((s, u) => s + Math.tanh(u.w1 * x + u.w2 * y + u.b), 0) - (list.length - 1.5))), HALF, pal);
  }, [k, spread, bias, combined, pal]);

  return (
    <FigureFrame
      id="a2-layer"
      title="A few neurons, and the shape they make together"
      tag="Computed live"
      caption="Each neuron cuts the plane once. Combine their outputs with weights of the next neuron's own and the cuts add up to a region: a strip, a corner, a box. That is all a hidden layer is: a handful of straight cuts, recombined."
    >
      <div className="grid gap-4 md:grid-cols-[150px_minmax(0,1fr)]">
        <div className="space-y-2" data-testid="layer-thumbs">
          {us.map((u, i) => (
            <Thumb key={i} field={(x, y) => Math.tanh(u.w1 * x + u.w2 * y + u.b)} label={`neuron ${i + 1}`} />
          ))}
        </div>
        <div>
          {combined ? (
            <div>
              <p className="mb-1 text-[12px] font-semibold text-ink">Their sum, squashed again</p>
              <canvas ref={big} width={80} height={80} className="aspect-square w-full max-w-[280px] rounded-md border border-hairline" role="img" aria-label="The region the combined neurons carve out" />
            </div>
          ) : (
            <p className="rounded-md bg-surface-2 px-3 py-6 text-center text-[13px] text-ink-soft">Switch on the combined region to see how the cuts add up.</p>
          )}
        </div>
      </div>
      <div className="mt-4 grid gap-x-8 gap-y-1.5 md:grid-cols-2">
        <Slider label="neurons" value={k} min={1} max={6} step={1} digits={0} onChange={setK} labelWidth="w-16" />
        <Slider label="spread" value={spread} min={0} max={1} step={0.01} onChange={setSpread} labelWidth="w-16" />
        <Slider label="bias" value={bias} min={-3} max={3} step={0.05} onChange={setBias} labelWidth="w-16" />
        <div className="flex items-center">
          <FigButton pressed={combined} onClick={() => setCombined((v) => !v)}>
            {combined ? "Combined region: on" : "Combined region: off"}
          </FigButton>
        </div>
      </div>
    </FigureFrame>
  );
}

"use client";

import { useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { makeRng } from "@/modules/learn/lib/rng";
import { distribution, drawIndex, entropy, softmaxT } from "@/modules/learn/lib/sampling";

const CANDIDATES = ["table", "floor", "shelf", "desk", "roof", "moon", "ocean", "carpet"];
/** Made-up raw scores for the word after "The lamp was left on the". */
const LOGITS = [3.2, 2.6, 2.0, 1.4, 0.2, -0.5, -1.5, -2.5];

/** Temperature, top-k and top-p on one fixed set of scores. */
export default function C9Sample() {
  const [temperature, setTemperature] = useState(1);
  const [topK, setTopK] = useState(0);
  const [topP, setTopP] = useState(1);
  const [drawn, setDrawn] = useState<string[]>([]);
  const rng = useRef(makeRng(7));
  const scaled = softmaxT(LOGITS, temperature);
  const final = distribution(LOGITS, { temperature, topK: topK || undefined, topP });
  const kept = final.filter((p) => p > 0).length;
  const topShare = Math.max(...final);
  const H = entropy(final);
  return (
    <FigureFrame
      id="c9-sample"
      title="Temperature, top-k and top-p on one set of scores"
      tag="Computed live"
      bodyClassName="leading-5"
      caption={`These eight made-up scores stand for a model's raw outputs for the word after "The lamp was left on the". Temperature divides the scores before the softmax: low makes the leader even more likely, high flattens the field. Top-k then keeps only the k most likely words, and top-p keeps the smallest group of words whose probabilities add up to p; what remains is rescaled to add up to 1. The pale bar is the probability after temperature alone.`}
    >
      <div className="space-y-1">
        <Slider label="Temperature" value={temperature} min={0} max={2} step={0.05} digits={2} labelWidth="w-24" onChange={setTemperature} />
        <Slider label="Top-k (0 = off)" value={topK} min={0} max={8} step={1} digits={0} labelWidth="w-24" onChange={setTopK} />
        <Slider label="Top-p (1 = off)" value={topP} min={0.1} max={1} step={0.05} digits={2} labelWidth="w-24" onChange={setTopP} />
      </div>
      <ul className="mt-3 space-y-1" data-testid="sample-bars">
        {CANDIDATES.map((w, i) => (
          <li key={w} className="grid grid-cols-[64px_minmax(0,1fr)_52px] items-center gap-2 text-[12px]">
            <span className={`font-mono ${final[i] > 0 ? "text-ink" : "text-ink-faint line-through"}`}>{w}</span>
            <span className="relative h-3 rounded-full bg-border">
              <span className="absolute inset-y-0 left-0 rounded-full bg-info/25" style={{ width: `${scaled[i] * 100}%` }} />
              <span className="absolute inset-y-0 left-0 rounded-full bg-info" style={{ width: `${final[i] * 100}%` }} />
            </span>
            <span className="text-right font-mono text-ink tabular-nums">{fmt(final[i] * 100, 1)} %</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="sample-readout">
        The most likely word has a share of <span className="font-mono" data-testid="sample-top-share">{fmt(topShare * 100, 1)} %</span>. {kept} of {CANDIDATES.length} words are still possible. Entropy: {fmt(H, 2)} nats{temperature === 0 ? " (temperature 0 always picks the highest score)" : ""}.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <FigButton
          onClick={() => {
            const i = drawIndex(final, rng.current.next());
            setDrawn((d) => [...d.slice(-11), CANDIDATES[i]]);
          }}
        >
          Draw a word
        </FigButton>
        <FigButton
          onClick={() => {
            setDrawn([]);
            rng.current = makeRng(7);
          }}
        >
          Clear
        </FigButton>
        <span className="font-mono text-[12px] text-ink" data-testid="sample-draws">
          {drawn.length ? drawn.join("  ") : "Draw a word to start"}
        </span>
      </div>
    </FigureFrame>
  );
}

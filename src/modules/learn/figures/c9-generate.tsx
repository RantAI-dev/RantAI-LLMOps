"use client";

import { useRef, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, PARAMS, topWords, word } from "@/modules/learn/figures/micro/model";
import { MICRO_VOCAB, microEncode } from "@/modules/learn/lib/corpus";
import { nextLogits } from "@/modules/learn/lib/micro";
import { makeRng } from "@/modules/learn/lib/rng";
import { distribution, drawIndex } from "@/modules/learn/lib/sampling";

const PROMPTS = ["ana reads the", "ledger : iron tin gold ;", "ledger : ruby jade ;", "cy bakes the"];

/** Generating with the trained micro model: pick a prompt, set the sampler, and draw one word at a time. */
export default function C9Generate() {
  const [prompt, setPrompt] = useState(PROMPTS[1]);
  const [ids, setIds] = useState<number[]>(() => microEncode(PROMPTS[1]));
  const [last, setLast] = useState<{ id: number; p: number }[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [temperature, setTemperature] = useState(1);
  const [topK, setTopK] = useState(0);
  const [topP, setTopP] = useState(1);
  const rng = useRef(makeRng(21));
  const full = ids.length >= CFG.ctx;

  const reset = (p: string) => {
    setPrompt(p);
    setIds(microEncode(p));
    setLast(null);
    setChosen(null);
    rng.current = makeRng(21);
  };
  const step = (cur: number[]): number[] => {
    const logits = nextLogits(CFG, PARAMS, cur);
    const dist = distribution(logits, { temperature, topK: topK || undefined, topP });
    const pick = drawIndex(dist, rng.current.next());
    setLast(topWords(dist, 6));
    setChosen(pick);
    return [...cur, pick];
  };
  const stepOnce = () => {
    if (ids.length < CFG.ctx) setIds(step(ids));
  };
  const stepMany = () => {
    let c = ids;
    for (let i = 0; i < 8 && c.length < CFG.ctx; i++) {
      c = step(c);
      if (word(c[c.length - 1]) === ".") break;
    }
    setIds(c);
  };
  const nPrompt = microEncode(prompt).length;
  return (
    <FigureFrame
      id="c9-generate"
      title="Generating with the small trained model"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="The same loop real chatbots run: ask the model for scores, turn them into probabilities with the sampler you set, draw one word, add it to the text and repeat. Draws use a fixed seed, so the same settings always give the same text. Try a ledger prompt at temperature 0 and then at 2, or restrict the choice with top-k 1, and watch whether the list gets copied correctly."
    >
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Prompts">
        <span className="text-[12px] text-ink-soft">Prompt</span>
        {PROMPTS.map((p) => (
          <FigButton key={p} pressed={prompt === p} onClick={() => reset(p)}>
            {p}
          </FigButton>
        ))}
      </div>
      <div className="mt-3 space-y-1">
        <Slider label="Temperature" value={temperature} min={0} max={2} step={0.05} digits={2} labelWidth="w-24" onChange={setTemperature} />
        <Slider label="Top-k (0 = off)" value={topK} min={0} max={10} step={1} digits={0} labelWidth="w-24" onChange={setTopK} />
        <Slider label="Top-p (1 = off)" value={topP} min={0.1} max={1} step={0.05} digits={2} labelWidth="w-24" onChange={setTopP} />
      </div>
      <p className="mt-3 min-h-[3.25rem] rounded-md bg-surface-2 px-3 py-2 font-mono text-[13px] leading-6 text-ink" aria-live="polite" data-testid="generate-text">
        {ids.map((id, i) => (
          <span key={i} className={i < nPrompt ? "text-ink-soft" : "font-semibold text-ink"}>
            {MICRO_VOCAB[id]}{" "}
          </span>
        ))}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <FigButton onClick={stepOnce}>Draw next word</FigButton>
        <FigButton onClick={stepMany}>Draw up to 8 words</FigButton>
        <FigButton onClick={() => reset(prompt)}>Start over</FigButton>
        {full ? <span className="text-[12px] text-ink-soft">The context of {CFG.ctx} words is full.</span> : null}
      </div>
      {last ? (
        <div className="mt-3">
          <p className="mb-1 text-[12px] text-ink-soft">The last draw: most likely words after sampling settings (the chosen one is marked)</p>
          <ul className="space-y-1" data-testid="generate-dist">
            {last.map((g) => (
              <li key={g.id} className="grid grid-cols-[84px_minmax(0,1fr)_52px] items-center gap-2 text-[12px]">
                <span className={`font-mono ${g.id === chosen ? "font-semibold text-ink" : "text-ink"}`}>
                  {word(g.id)}
                  {g.id === chosen ? " ◀" : ""}
                </span>
                <span className="h-2 rounded-full bg-border">
                  <span className="block h-2 rounded-full bg-info" style={{ width: `${g.p * 100}%` }} />
                </span>
                <span className="text-right font-mono text-ink">{fmt(g.p * 100, 1)} %</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </FigureFrame>
  );
}

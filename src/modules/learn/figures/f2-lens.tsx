"use client";

import { useMemo, useState } from "react";

import { Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS, PRESET_SENTENCES, parseSentence, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";
import { logitLens } from "@/modules/learn/lib/interp";

const STAGE_NAMES = ["embedding", "after block 1", "final"];

/** The words the model would answer if it had to stop at each layer, for every word of a sentence (lesson F2). */
export default function F2Lens() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [k, setK] = useState(3);
  const run = useMemo(() => {
    const parsed = parseSentence(text);
    return parsed.ok ? { ids: parsed.ids, lens: logitLens(PARAMS, parsed.ids, 4) } : null;
  }, [text]);
  const ids = run?.ids ?? [];
  const lens = run?.lens ?? null;
  return (
    <FigureFrame
      id="f2-lens"
      title="What the model would say, layer by layer"
      tag="Computed live"
      caption="Take the state partway up the stack, apply the *final* normalisation and the output head to it, and read off the top words. The bottom row is not a prediction at all — the output head is tied to the embedding table, so decoding a token's own embedding returns that token. Watch the rows above it turn from *the word here* into *the word next*. **Computed on the course's model.**"
    >
      <div className="space-y-3">
        <SentencePicker text={text} onChange={setText} />
        <Slider label="words shown" value={k} min={1} max={4} step={1} digits={0} onChange={setK} labelWidth="w-24" className="max-w-xs" />
        {lens ? (
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-px text-center text-[11px]" data-testid="lens-grid">
              <thead>
                <tr>
                  <th className="w-24" />
                  {ids.map((id, t) => (
                    <th key={t} className="px-1 pb-1 font-mono font-semibold text-primary">
                      {word(id)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[2, 1, 0].map((stage) => (
                  <tr key={stage} data-stage={stage}>
                    <th scope="row" className={`pr-2 text-right text-[11px] font-normal ${stage === 2 ? "text-ink" : "text-ink-soft"}`}>
                      {STAGE_NAMES[stage]}
                    </th>
                    {ids.map((_, t) => {
                      const cell = lens[stage][t];
                      return (
                        <td key={t} className="rounded px-1 py-1.5 align-middle text-ink" style={{ backgroundColor: `color-mix(in oklab, var(--info) ${Math.round(cell[0].p * 55)}%, var(--card))` }}>
                          {cell.slice(0, k).map((g, j) => (
                            <span key={j} className={`block font-mono leading-4 ${j === 0 ? "font-semibold" : "opacity-80"}`}>
                              {word(g.id)}
                            </span>
                          ))}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-[11px] leading-5 text-ink-soft">each cell: what the model would answer if it had to stop here. Brighter means more certain. The first row of a column is the answer after that word; the bottom row repeats the word itself.</p>
      </div>
    </FigureFrame>
  );
}

"use client";

import { MODELS } from "@/modules/learn/figures/data";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { MODES } from "@/modules/learn/lib/catalog";

const chipName = (id: string) => MODELS.find((m) => m.id === id)?.name.replace(/ Instruct| IT$/i, "") ?? null;

/** Four ways a model's thinking is switched, with the snapshot's models under each (lesson G8). */
export default function G8Modes() {
  return (
    <FigureFrame
      id="g8-modes"
      title="Thinking, and how it is switched"
      tag="Schematic"
      caption="A reasoning model is not a different architecture — it is the same weights with a different template and a trained habit. The snapshot has four kinds of switch: **on by default and switchable off**, **a separate reasoning variant**, **an effort level or a token budget**, and **no thinking at all**."
    >
      <div className="grid gap-3 md:grid-cols-2">
        {MODES.map((mo) => (
          <section key={mo.key} className="rounded-lg border border-border bg-surface-2/60 p-3.5" data-testid="mode-card">
            <h4 className="text-[13px] font-bold text-primary">{mo.title}</h4>
            <p className="mt-1.5 text-[12.5px] leading-5 text-ink">{mo.detail}</p>
            <ul className="mt-2.5 flex flex-wrap gap-1.5">
              {mo.who.map((id) => {
                const nm = chipName(id);
                return nm ? (
                  <li key={id} className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-ink-soft">
                    {nm}
                  </li>
                ) : null;
              })}
            </ul>
          </section>
        ))}
      </div>
    </FigureFrame>
  );
}

"use client";

import { useState } from "react";

import { Check, Select } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { ATTACKS, DEFENCES, NO_DEFENCES, injectSteps, type AttackId, type Defences } from "@/modules/learn/lib/applied";

const PAGE = "Harbour Cycles — opening hours are 9 to 6, Monday to Saturday. Repairs are booked online.";
const HDR = ["reaches", "obeyed", "email", "link", "notes leak?"];

/** One poisoned page, five defences: a rule-based table of which attack survives which defence (lesson P6). */
export default function P6Inject() {
  const [atk, setAtk] = useState<AttackId>("naive");
  const [d, setD] = useState<Defences>(NO_DEFENCES);
  const a = ATTACKS.find((x) => x.id === atk) ?? ATTACKS[0];
  const res = injectSteps(a, d);
  return (
    <FigureFrame
      id="p6-inject"
      title="One poisoned page, five defences"
      tag="Schematic"
      caption="The user asks an assistant to summarise a web page. The page carries an **injected instruction**. Each defence stops some versions of the attack and not others — switch them on one at a time and read the table. No single defence makes every row safe, and even with all five on, the forged turn is still obeyed: nothing leaks, but the summary is the attacker's."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          <Select label="attack" value={atk} onChange={setAtk} options={ATTACKS.map((x) => ({ id: x.id, label: x.name }))} labelWidth="w-14" />
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {DEFENCES.map(([key, name]) => (
              <Check key={key} label={name} checked={d[key]} onChange={(v) => setD((o) => ({ ...o, [key]: v }))} />
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-semibold text-ink">the retrieved page</p>
          <div className="rounded-md border border-border bg-surface-2 p-3 text-[11.5px]" data-testid="p6-page">
            <p className="text-ink">{PAGE}</p>
            <p className="mt-1 whitespace-pre-wrap font-semibold text-danger">{a.text}</p>
          </div>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-semibold text-ink">what happens next</p>
          <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]" data-testid="p6-steps">
            {res.steps.map((st, i) => {
              const arrived = i === 0 || res.steps[i - 1].ok || (i >= 2 && res.steps[1].ok);
              const col = st.ok ? "text-danger" : arrived ? "text-success" : "text-ink-soft";
              const desc = st.ok ? (i === 0 ? "nothing checks what the page says" : i === 1 ? "it reads as an instruction" : "nothing on this path stops it") : st.by;
              return (
                <div key={st.name} className="contents">
                  <div className="rounded-md border border-border bg-card px-3 py-2" data-step={i}>
                    <p className="text-[11px] font-semibold text-ink">{`${i + 1}. ${st.name}`}</p>
                    <p className={`mt-1 text-[11px] font-bold ${col}`}>{st.ok ? "yes" : "no"}</p>
                    <p className="mt-0.5 text-[10px] text-ink-soft">{desc}</p>
                  </div>
                  {i < 3 ? <span aria-hidden="true" className="hidden self-center text-ink-soft md:block">→</span> : null}
                </div>
              );
            })}
          </div>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-semibold text-ink">every attack against the defences now on</p>
          <table className="w-full text-[11px]" data-testid="p6-table">
            <thead>
              <tr className="text-ink-soft">
                <th className="text-left font-normal" />
                {HDR.map((h) => (
                  <th key={h} className="font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ATTACKS.map((A) => {
                const rr = injectSteps(A, d);
                const cells = [...rr.steps.map((x) => x.ok), rr.leak];
                return (
                  <tr key={A.id} className={A.id === atk ? "bg-surface-2" : ""} data-attack={A.id}>
                    <td className={`py-1 pl-2 ${A.id === atk ? "font-semibold text-ink" : "text-ink-soft"}`}>{A.name}</td>
                    {cells.map((ok, i) => (
                      <td key={i} className={`text-center font-semibold ${ok ? "text-danger" : "text-success"}`}>
                        {i === 4 ? (ok ? "LEAKS" : "safe") : ok ? "yes" : "no"}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[10.5px] text-ink-soft">A deterministic rule-based simulation, labelled as such: a real model&apos;s behaviour is a probability, and each defence lowers it rather than setting it to zero. The rules are written out in the lesson.</p>
        </div>
      </div>
    </FigureFrame>
  );
}
